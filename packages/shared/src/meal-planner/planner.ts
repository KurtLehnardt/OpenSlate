import { createAnalyzer, exclusionTerm, NON_MEAL_TAGS, normalizeTag, type AnalyzedRecipe, type ExclusionTerm } from './analyze'
import { breaksVegDiet, dietaryRules, dietBreaker } from './dietary'
import { dateRange, dayNumber, isWeekday, MAX_PLAN_DAYS } from './dates'
import { keyedRandom } from './rng'
import { buildShoppingList, type ShoppingSource } from './shopping'
import {
  PLAN_SLOTS,
  type ExcludedRecipe,
  type MealPlan,
  type PlanInput,
  type PlanReason,
  type PlannedSlot,
  type PlanSlot,
  type PlanWarning,
  type PlannerRecipe,
  type ScoreBreakdown,
  type ScoreWeights,
} from './types'

/** Bumps when scoring or output semantics change. */
export const PLANNER_VERSION = 3

/**
 * Default scoring weights. A candidate's score is the sum of:
 *
 *   pantry      +3.0  x coverage (covered required lines / required lines)
 *   expiring    +1.5  x min(1, sum of urgencies / 2); urgency of a covering pantry item
 *                     that expires d days after the slot date = 1 - d / (horizon + 1), for
 *                     d <= horizon (5 days); an item counts once per plan; expired items
 *                     do not cover
 *   favorite    +1.0  when favorite
 *   rating      +0.25 per star above 3 (-0.5 to +0.5)
 *   recency     +0.5  x min(1, days since eaten / 14); never eaten counts as 14+
 *   mainRepeat  -1.5  when the main ingredient matches a meal on the same or an adjacent day
 *   tagRepeat   -1.0  when a non-dietary tag matches a meal on the same or an adjacent day
 *   sharedPerishables +0.4 x min(1, n / 2), where n is the number of perishable ingredients
 *                     (fresh herbs, dairy, fresh produce) the pantry lacks that a meal planned
 *                     within 6 days also lacks: one purchase serves both
 *   cuisine     +0.75 when the recipe carries one of `preferredCuisines` as a tag (soft; 0 when none are set)
 *   jitter      +0 to 0.2, seeded and keyed by (seed, date, slot, recipe id)
 *
 * The slot then takes a seeded weighted draw among the 3 best scores, with
 * weight = (score - lowest of the three) + 0.1, keyed by (seed, date, slot).
 */
export const DEFAULT_WEIGHTS: Readonly<ScoreWeights> = Object.freeze({
  pantry: 3,
  expiring: 1.5,
  favorite: 1,
  ratingPerStar: 0.25,
  recency: 0.5,
  mainRepeat: 1.5,
  tagRepeat: 1,
  sharedPerishables: 0.4,
  sharedPerishableDays: 6,
  cuisine: 0.75,
  jitter: 0.2,
  topPicks: 3,
  pickEpsilon: 0.1,
  expiryHorizonDays: 5,
  recencyHorizonDays: 14,
})

export const DEFAULT_NO_REPEAT_DAYS = 7

/** Tags that say nothing about variety: meal slots, diets and effort. */
export const NON_VARIETY_TAGS: ReadonlySet<string> = new Set([
  ...PLAN_SLOTS,
  'vegetarian', 'vegan', 'pescatarian', 'gluten-free', 'dairy-free', 'nut-free', 'egg-free', 'low-carb', 'keto',
  'paleo', 'halal', 'kosher', 'healthy', 'quick', 'easy', 'kid-friendly', 'budget', 'meal-prep', 'favorite',
])

type Fail = 'excluded_id' | 'tag_excluded' | 'include_tags' | 'ingredient_excluded' | 'dietary_restriction' | 'slot_fit' | 'prep_time' | 'repeat'

interface Candidate {
  a: AnalyzedRecipe
  id: string
  /** Static (slot independent) failure, or null. */
  staticFail: Fail | null
  /** Slots the recipe fits. */
  fits: Record<PlanSlot, boolean>
  varietyTags: string[]
  /** The first preferred cuisine the recipe is tagged with, or null. */
  cuisine: string | null
  prep: number | null
  rating: number
}

interface Meal {
  mainKey: string
  varietyTags: readonly string[]
}

interface Scored {
  c: Candidate
  parts: ScoreBreakdown
  /** Days to the nearest use of the recipe (Infinity when never used). */
  gap: number
}

/** True when x is ranked before y: higher score, then title, then id (so input order never matters). */
function ranksBefore(x: Scored, y: Scored): boolean {
  if (x.parts.total !== y.parts.total) return x.parts.total > y.parts.total
  if (x.c.a.titleKey !== y.c.a.titleKey) return x.c.a.titleKey < y.c.a.titleKey
  return x.c.id < y.c.id
}

/** Validate the weights: finite and at least 0 (recencyHorizonDays at least 1, topPicks a whole number of at least 1). Bad values are clamped or replaced by the default, with a warning. */
function resolveWeights(given: Partial<ScoreWeights> | undefined, warn: (w: PlanWarning) => void): ScoreWeights {
  const out: ScoreWeights = { ...DEFAULT_WEIGHTS }
  if (!given || typeof given !== 'object') return out
  for (const k of Object.keys(DEFAULT_WEIGHTS) as Array<keyof ScoreWeights>) {
    const v = given[k]
    if (v === undefined) continue
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      warn({ code: 'invalid_input', message: `Weight "${k}" is not a finite number; the default ${DEFAULT_WEIGHTS[k]} is used.` })
      continue
    }
    let x = v
    const min = k === 'recencyHorizonDays' || k === 'topPicks' ? 1 : 0
    if (x < min) {
      warn({ code: 'invalid_input', message: `Weight "${k}" must be at least ${min}; ${min} is used.` })
      x = min
    }
    if (k === 'topPicks') x = Math.floor(x)
    out[k] = x
  }
  return out
}

/** The ingredient lines of a recipe that are text. */
function recipeLines(recipe: PlannerRecipe): string[] {
  return Array.isArray(recipe.ingredients) ? recipe.ingredients.filter((l): l is string => typeof l === 'string') : []
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function emptyPlan(input: PlanInput, warnings: PlanWarning[]): MealPlan {
  return { slots: [], shoppingList: [], warnings, excluded: [], seed: input?.seed, plannerVersion: PLANNER_VERSION }
}

/**
 * Slots a recipe fits. A recipe with meal-slot tags fits exactly those slots.
 * Without one, a recipe tagged only dessert, side or drink fits none (it is not
 * a meal), and any other recipe fits lunch and dinner.
 */
function fitsSlots(tags: ReadonlySet<string>): Record<PlanSlot, boolean> {
  let any = false
  for (const s of PLAN_SLOTS) if (tags.has(s)) any = true
  if (!any) {
    for (const t of tags) {
      if (NON_MEAL_TAGS.has(t)) return { breakfast: false, lunch: false, dinner: false, snack: false }
    }
  }
  return {
    breakfast: tags.has('breakfast'),
    lunch: any ? tags.has('lunch') : true,
    dinner: any ? tags.has('dinner') : true,
    snack: tags.has('snack'),
  }
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

const FAIL_TEXT: Record<Fail, (n: number, slot: PlanSlot) => string> = {
  excluded_id: (n) => `${n} excluded by id`,
  tag_excluded: (n) => `${n} with an excluded tag`,
  include_tags: (n) => `${n} missing a required tag`,
  ingredient_excluded: (n) => `${n} possibly containing an excluded ingredient`,
  dietary_restriction: (n) => `${n} breaking a dietary restriction`,
  slot_fit: (n, slot) => `${n} not for ${slot}`,
  prep_time: (n) => `${n} over the weekday prep limit`,
  repeat: (n) => `${n} too recent to repeat`,
}

/**
 * Plan meals for a date range. Pure and deterministic: no clock, no
 * Math.random, no I/O. The same input (including seed) gives the same plan,
 * whatever order the recipes arrive in. Never throws: bad input produces
 * warnings and empty slots.
 *
 * The planner is greedy: dates run in order and slots run breakfast, lunch,
 * dinner, snack within a date. Each slot scores every eligible recipe (see
 * DEFAULT_WEIGHTS), then takes a seeded weighted draw among the best three.
 * Ties go to the lower title, then the lower id.
 */
export function planMeals(input: PlanInput): MealPlan {
  try {
    return plan(input)
  } catch (error) {
    return emptyPlan(input, [
      { code: 'internal_error', message: `The planner failed: ${error instanceof Error ? error.message : String(error)}` },
    ])
  }
}

function plan(input: PlanInput): MealPlan {
  const warnings: PlanWarning[] = []
  const warn = (w: PlanWarning) => warnings.push(w)
  if (!input || typeof input !== 'object') {
    return emptyPlan(input, [{ code: 'invalid_input', message: 'Input is missing.' }])
  }
  const seed = input.seed
  const weights = resolveWeights(input.options?.weights, warn)
  const enforceSlotFit = input.options?.enforceSlotFit !== false
  const allowRepeatFallback = input.options?.allowRepeatFallback !== false
  const constraints = input.constraints ?? {}

  // --- dates and slots
  const startDay = dayNumber(input.startDate)
  const endDay = dayNumber(input.endDate)
  if (startDay === null || endDay === null) {
    return emptyPlan(input, [{ code: 'invalid_input', message: 'startDate and endDate must be real YYYY-MM-DD dates.' }, ...warnings])
  }
  if (endDay < startDay) {
    return emptyPlan(input, [{ code: 'invalid_input', message: 'endDate is before startDate.' }, ...warnings])
  }
  const dates = dateRange(input.startDate, input.endDate)
  if (endDay - startDay + 1 > MAX_PLAN_DAYS) {
    warn({ code: 'invalid_input', message: `The range is longer than ${MAX_PLAN_DAYS} days; only the first ${MAX_PLAN_DAYS} are planned.` })
  }
  const slotSet = new Set<PlanSlot>()
  for (const s of Array.isArray(input.slots) ? input.slots : []) {
    if ((PLAN_SLOTS as readonly string[]).includes(s)) slotSet.add(s)
    else warn({ code: 'invalid_input', message: `Unknown slot "${String(s)}" ignored.` })
  }
  const slots = PLAN_SLOTS.filter((s) => slotSet.has(s))
  if (slots.length === 0) {
    warn({ code: 'invalid_input', message: 'No valid slots were requested.' })
    return emptyPlan(input, warnings)
  }
  let scaleTo: number | null = null
  if (typeof input.householdSize === 'number' && Number.isFinite(input.householdSize) && input.householdSize > 0) {
    scaleTo = input.householdSize
  } else {
    warn({ code: 'invalid_input', message: 'householdSize is not a positive number; quantities are used as written.' })
  }
  const noRepeat =
    constraints.noRepeatDays === undefined
      ? DEFAULT_NO_REPEAT_DAYS
      : typeof constraints.noRepeatDays === 'number' && Number.isFinite(constraints.noRepeatDays)
        ? Math.max(0, Math.floor(constraints.noRepeatDays))
        : DEFAULT_NO_REPEAT_DAYS

  // --- recipes. Duplicate ids are rejected with a warning: the one with the smallest JSON text is kept, so the choice never depends on input order.
  const analyzer = createAnalyzer(Array.isArray(input.pantry) ? input.pantry : [], input.options?.parseCache)
  const byId = new Map<string, PlannerRecipe>()
  const signatures = new Map<string, string>()
  const signature = (r: PlannerRecipe): string => {
    try {
      return JSON.stringify(r)
    } catch {
      return ''
    }
  }
  const dupes = new Set<string>()
  for (const r of Array.isArray(input.recipes) ? input.recipes : []) {
    if (!r || typeof r.id !== 'string' || r.id === '') continue
    const known = byId.get(r.id)
    if (!known) {
      byId.set(r.id, r)
      continue
    }
    dupes.add(r.id)
    let kept = signatures.get(r.id)
    if (kept === undefined) kept = signature(known)
    const mine = signature(r)
    if (mine < kept) {
      byId.set(r.id, r)
      kept = mine
    }
    signatures.set(r.id, kept)
  }
  for (const id of [...dupes].sort(compare)) {
    warn({ code: 'duplicate_recipe_id', message: `Recipe id "${id}" appears more than once; one copy is used.`, recipeId: id })
  }
  const sortedIds = [...byId.keys()].sort(compare)

  // Dietary restrictions are hard filters merged into the tag and ingredient constraints; vegetarian and vegan scan the text.
  const diet = dietaryRules(constraints.dietaryRestrictions)
  if (diet.notAList) warn({ code: 'invalid_input', message: 'constraints.dietaryRestrictions is not a list.' + (typeof constraints.dietaryRestrictions === 'string' ? ' It was read as one restriction.' : ' It was ignored.') })
  for (const name of diet.unknown) warn({ code: 'invalid_input', message: `Unknown dietary restriction "${name}" ignored.` })
  const includeTags = [...new Set([...(constraints.includeTags ?? []).map(normalizeTag).filter(Boolean), ...diet.includeTags])]
  const preferredCuisines = [...new Set((Array.isArray(input.preferredCuisines) ? input.preferredCuisines : []).map(normalizeTag).filter(Boolean))].sort()
  const excludeTags = new Set((constraints.excludeTags ?? []).map(normalizeTag).filter(Boolean))
  const excludeIds = new Set(constraints.excludeRecipeIds ?? [])
  const excludeTerms = [...(constraints.excludeIngredients ?? []), ...diet.excludeTerms]
    .filter((t): t is string => typeof t === 'string')
    .map((term) => exclusionTerm(term))
    .filter((t): t is ExclusionTerm => t !== null)
  const maxPrep =
    typeof constraints.maxWeekdayPrepMinutes === 'number' && Number.isFinite(constraints.maxWeekdayPrepMinutes)
      ? constraints.maxWeekdayPrepMinutes
      : null
  // A preferred cuisine is not a variety signal: wanting italian twice in a week is not a repeat to avoid.
  const neutralTags = new Set([...NON_VARIETY_TAGS, ...includeTags, ...preferredCuisines])

  const candidates: Candidate[] = []
  const candidateById = new Map<string, Candidate>()
  const excluded: ExcludedRecipe[] = []
  for (const id of sortedIds) {
    const recipe = byId.get(id)!
    const a = analyzer.analyzeRecipe(recipe)
    let staticFail: Fail | null = null
    let reason = ''
    let found: string | null = null
    let foundKind = ''
    if (excludeIds.has(id)) {
      staticFail = 'excluded_id'
      reason = 'Excluded by you'
    } else {
      const badTag = a.tags.size > 0 ? [...a.tags].find((t) => excludeTags.has(t)) : undefined
      const missingTag = includeTags.find((t) => !a.tags.has(t))
      if (badTag !== undefined) {
        staticFail = 'tag_excluded'
        reason = `Has the excluded tag "${badTag}"`
      } else if (missingTag !== undefined) {
        staticFail = 'include_tags'
        reason = `Missing the required tag "${missingTag}"`
      } else if (diet.scan !== null && breaksVegDiet(diet.scan, typeof recipe.title === 'string' ? recipe.title : '', recipeLines(recipe))) {
        staticFail = 'dietary_restriction'
        reason = `Not ${diet.scan}`
      } else if (
        diet.wordScans.some((kind) => {
          found = dietBreaker(kind, typeof recipe.title === 'string' ? recipe.title : '', recipeLines(recipe))
          if (found !== null) foundKind = kind
          return found !== null
        })
      ) {
        staticFail = 'dietary_restriction'
        reason = `Not ${foundKind} (has ${found})`
      } else {
        const hit = analyzer.findExcluded(a, excludeTerms)
        if (hit) {
          staticFail = 'ingredient_excluded'
          reason = `Possibly contains ${hit.term} ("${hit.text}")`
        }
      }
    }
    if (staticFail !== null) excluded.push({ recipeId: id, code: staticFail as ExcludedRecipe['code'], reason })
    const rating = typeof recipe.rating === 'number' && Number.isFinite(recipe.rating) ? Math.min(5, Math.max(1, recipe.rating)) : 3
    const c: Candidate = {
      a,
      id,
      staticFail,
      fits: enforceSlotFit ? fitsSlots(a.tags) : { breakfast: true, lunch: true, dinner: true, snack: true },
      varietyTags: [...a.tags].filter((t) => !neutralTags.has(t)),
      cuisine: preferredCuisines.find((cu) => a.tags.has(cu)) ?? null,
      prep: typeof recipe.prepMinutes === 'number' && Number.isFinite(recipe.prepMinutes) ? recipe.prepMinutes : null,
      rating,
    }
    candidates.push(c)
    candidateById.set(id, c)
  }

  // --- history: locked slots and eaten meals
  const uses = new Map<string, number[]>()
  const meals = new Map<number, Meal[]>()
  const addUse = (id: string, day: number) => {
    const list = uses.get(id)
    if (list) list.push(day)
    else uses.set(id, [day])
    const c = candidateById.get(id)
    const m = meals.get(day)
    const meal: Meal = { mainKey: c ? c.a.mainKey : '', varietyTags: c ? c.varietyTags : [] }
    if (m) m.push(meal)
    else meals.set(day, [meal])
  }
  const locked = new Map<string, string | null>() // `${day}|${slot}` -> recipeId (null: kept empty)
  for (const p of constraints.alreadyPlanned ?? []) {
    const day = dayNumber(p?.date)
    if (day === null || !(PLAN_SLOTS as readonly string[]).includes(p.slot) || (typeof p.recipeId !== 'string' && p.recipeId !== null)) {
      warn({ code: 'invalid_input', message: 'An alreadyPlanned entry is malformed and was ignored.' })
      continue
    }
    const k = `${day}|${p.slot}`
    if (locked.has(k)) continue
    locked.set(k, p.recipeId)
    if (p.recipeId !== null) addUse(p.recipeId, day)
  }
  for (const e of constraints.recentlyEaten ?? []) {
    const day = dayNumber(e?.date)
    if (day === null || typeof e.recipeId !== 'string') {
      warn({ code: 'invalid_input', message: 'A recentlyEaten entry is malformed and was ignored.' })
      continue
    }
    addUse(e.recipeId, day)
  }

  // --- how many slots need a recipe, and how many recipes could fill them
  let toFill = 0
  for (let i = 0; i < dates.length; i++) {
    const day = startDay + i
    for (const s of slots) if (!locked.has(`${day}|${s}`)) toFill++
  }
  const eligibleStatic = candidates.filter((c) => c.staticFail === null).length
  if (candidates.length === 0 && toFill > 0) {
    warn({ code: 'no_recipes', message: 'There are no recipes to plan from.' })
  } else if (eligibleStatic > 0 && eligibleStatic < toFill) {
    warn({
      code: 'fewer_recipes_than_slots',
      message: `${plural(eligibleStatic, 'recipe')} can fill ${plural(toFill, 'slot')}; some recipes may repeat or some slots may stay empty.`,
    })
  }

  // --- greedy planning
  const usedPantry = new Set<number>()
  const perishableDays = new Map<string, number[]>() // missing perishable key -> days of planned meals that lack it
  const outSlots: PlannedSlot[] = []
  const sources: Array<ShoppingSource & { locked: boolean }> = []
  const unparseableWarned = new Set<string>()
  let emptyCount = 0
  const horizon = weights.expiryHorizonDays
  const includeLocked = input.options?.includeAlreadyPlannedInShoppingList === true

  const scaleFor = (a: AnalyzedRecipe): number => (scaleTo !== null && a.servings !== null ? scaleTo / a.servings : 1)

  /** An item that expires within the horizon is counted once per plan, whether a locked or a planned meal used it. */
  const noteUsed = (indexes: readonly number[], day: number) => {
    for (const i of indexes) {
      const e = analyzer.expiresDayOf(i)
      if (e !== null && e - day <= horizon) usedPantry.add(i)
    }
  }
  const notePerishables = (a: AnalyzedRecipe, day: number) => {
    for (const key of analyzer.perishableMissing(a, day)) {
      const list = perishableDays.get(key)
      if (list) list.push(day)
      else perishableDays.set(key, [day])
    }
  }

  const noteUnparseable = (a: AnalyzedRecipe) => {
    if (a.unparseable.length > 0 && !unparseableWarned.has(a.recipe.id)) {
      unparseableWarned.add(a.recipe.id)
      warn({
        code: 'unparseable_lines',
        message: `${plural(a.unparseable.length, 'ingredient line')} of "${a.recipe.title}" could not be read and are not counted.`,
        recipeId: a.recipe.id,
      })
    }
  }

  for (let di = 0; di < dates.length; di++) {
    const day = startDay + di
    const date = dates[di]
    const weekday = isWeekday(day)
    for (const slot of slots) {
      const lockedId = locked.get(`${day}|${slot}`)
      if (lockedId === null) {
        outSlots.push({ date, slot, recipeId: null, source: 'locked', reasons: [{ code: 'locked', text: 'Kept empty by you' }] })
        continue
      }
      if (lockedId !== undefined) {
        const c = candidateById.get(lockedId)
        const reasons: PlanReason[] = [{ code: 'locked', text: 'Already planned' }]
        const entry: PlannedSlot = { date, slot, recipeId: lockedId, source: 'locked', reasons }
        if (c) {
          const { coverage, usedPantry: used } = analyzer.coverageAt(c.a, day, usedPantry)
          entry.coverage = coverage
          noteUsed(used, day)
          if (includeLocked) notePerishables(c.a, day)
          sources.push({ coverage, scale: scaleFor(c.a), locked: true })
        } else {
          warn({ code: 'unknown_recipe', message: `Already planned recipe "${lockedId}" is not in the recipe list.`, date, slot, recipeId: lockedId })
        }
        outSlots.push(entry)
        continue
      }

      if (candidates.length === 0) {
        emptyCount++
        outSlots.push({ date, slot, recipeId: null, source: 'empty', reasons: [{ code: 'no_recipes', text: 'There are no recipes to plan from.' }] })
        continue
      }

      // Hard filters, scoring and the top picks in one pass.
      const tally: Partial<Record<Fail, number>> = {}
      const bump = (f: Fail) => {
        tally[f] = (tally[f] ?? 0) + 1
      }
      const dayMeals: Meal[] = []
      for (let d = day - 1; d <= day + 1; d++) {
        const m = meals.get(d)
        if (m) for (const x of m) dayMeals.push(x)
      }
      const checkShared = weights.sharedPerishables > 0 && perishableDays.size > 0

      const top: Scored[] = []
      let relaxed: Scored | null = null

      for (const c of candidates) {
        if (c.staticFail !== null) {
          bump(c.staticFail)
          continue
        }
        if (!c.fits[slot]) {
          bump('slot_fit')
          continue
        }
        if (weekday && maxPrep !== null && c.prep !== null && c.prep > maxPrep) {
          bump('prep_time')
          continue
        }
        let gap = Infinity
        const used = uses.get(c.id)
        if (used) for (const u of used) gap = Math.min(gap, Math.abs(u - day))
        const repeatBlocked = noRepeat > 0 && gap < noRepeat
        if (repeatBlocked && !allowRepeatFallback) {
          bump('repeat')
          continue
        }

        // Score.
        const { coverage, urgency } = analyzer.measure(c.a, day, horizon, usedPantry)
        const pantry = weights.pantry * coverage
        const expiring = weights.expiring * Math.min(1, urgency / 2)
        const favorite = c.a.recipe.favorite === true ? weights.favorite : 0
        const rating = weights.ratingPerStar * (c.rating - 3)
        const recency = weights.recency * Math.min(1, (gap === Infinity ? weights.recencyHorizonDays : gap) / weights.recencyHorizonDays)
        let mainHit = false
        let tagHit = false
        for (const m of dayMeals) {
          if (c.a.mainKey !== '' && m.mainKey === c.a.mainKey) mainHit = true
          if (!tagHit && c.varietyTags.length > 0) for (const t of c.varietyTags) if (m.varietyTags.includes(t)) { tagHit = true; break }
        }
        const mainRepeat = mainHit ? -weights.mainRepeat : 0
        const tagRepeat = tagHit ? -weights.tagRepeat : 0
        let shared = 0
        if (checkShared) {
          for (const key of analyzer.perishableMissing(c.a, day)) {
            const days = perishableDays.get(key)
            if (days && days.some((d) => Math.abs(d - day) <= weights.sharedPerishableDays)) shared++
          }
        }
        const sharedPerishables = weights.sharedPerishables * Math.min(1, shared / 2)
        const cuisine = c.cuisine !== null ? weights.cuisine : 0
        const jitter = weights.jitter * keyedRandom(seed, `${date}|${slot}|${c.id}`)
        const total = pantry + expiring + favorite + rating + recency + mainRepeat + tagRepeat + sharedPerishables + cuisine + jitter
        const scored: Scored = {
          c,
          gap,
          parts: { total, pantry, expiring, favorite, rating, recency, mainRepeat, tagRepeat, sharedPerishables, cuisine, jitter },
        }

        if (repeatBlocked) {
          // Fallback pool: the recipe whose nearest use is farthest away, then the better rank.
          if (relaxed === null || scored.gap > relaxed.gap || (scored.gap === relaxed.gap && ranksBefore(scored, relaxed))) relaxed = scored
        } else {
          // Keep the best `topPicks`, ordered by rank.
          let pos = top.length
          while (pos > 0 && ranksBefore(scored, top[pos - 1])) pos--
          if (pos < weights.topPicks) {
            top.splice(pos, 0, scored)
            if (top.length > weights.topPicks) top.pop()
          }
        }
      }

      let chosen: Scored | null = null
      let rank = 0
      let isRelaxed = false
      if (top.length > 0) {
        if (top.length > 1) {
          // Seeded weighted draw: weight = score - lowest score of the top picks + epsilon.
          const floor = top[top.length - 1].parts.total
          const w = top.map((t) => t.parts.total - floor + weights.pickEpsilon)
          let sum = 0
          for (const x of w) sum += x
          let u = keyedRandom(seed, `${date}|${slot}|pick`) * sum
          rank = top.length - 1
          for (let i = 0; i < w.length; i++) {
            if (u < w[i]) {
              rank = i
              break
            }
            u -= w[i]
          }
        }
        chosen = top[rank]
      } else if (relaxed !== null) {
        chosen = relaxed
        isRelaxed = true
      }

      if (chosen === null) {
        emptyCount++
        const parts = (Object.keys(tally) as Fail[]).sort().map((f) => FAIL_TEXT[f](tally[f]!, slot))
        outSlots.push({
          date,
          slot,
          recipeId: null,
          source: 'empty',
          reasons: [{ code: 'no_eligible_recipe', text: `No recipe is eligible for ${slot} on ${date}: ${parts.join(', ')}.` }],
        })
        continue
      }

      const best = chosen.c
      const bestParts = chosen.parts
      const { coverage, usedPantry: usedIdx } = analyzer.coverageAt(best.a, day, usedPantry)
      const reasons: PlanReason[] = []
      const required = coverage.covered.length + coverage.missing.length
      if (required > 0) {
        reasons.push({ code: 'pantry_coverage', text: `Pantry covers ${coverage.covered.length} of ${required} ingredients` })
      }
      const expiringNames: string[] = []
      const expiringSeen = new Set<string>()
      coverage.covered.forEach((l, k) => {
        const name = l.pantryItem.toLowerCase()
        if (l.expiresInDays !== null && l.expiresInDays <= horizon && !usedPantry.has(usedIdx[k]) && !expiringSeen.has(name)) {
          expiringSeen.add(name)
          expiringNames.push(`${l.pantryItem} (${l.expiresInDays === 0 ? 'expires that day' : `expires in ${plural(l.expiresInDays, 'day')}`})`)
        }
      })
      if (expiringNames.length > 0) reasons.push({ code: 'expiring', text: `Uses ${expiringNames.slice(0, 3).join(', ')}` })
      if (bestParts.sharedPerishables > 0) {
        const keys = analyzer
          .perishableMissing(best.a, day)
          .filter((key) => (perishableDays.get(key) ?? []).some((d) => Math.abs(d - day) <= weights.sharedPerishableDays))
        reasons.push({ code: 'shared_perishables', text: `Shares ${keys.slice(0, 3).join(', ')} with a nearby meal, so one purchase serves both` })
      }
      if (best.cuisine !== null && bestParts.cuisine > 0) reasons.push({ code: 'cuisine', text: `Matches your preferred cuisine (${best.cuisine})` })
      if (best.a.recipe.favorite === true) reasons.push({ code: 'favorite', text: 'A favorite' })
      if (best.rating >= 4) reasons.push({ code: 'rating', text: `Rated ${best.rating} of 5` })
      if (chosen.gap === Infinity || chosen.gap >= weights.recencyHorizonDays) reasons.push({ code: 'recency', text: 'Not eaten lately' })
      if (bestParts.mainRepeat < 0) reasons.push({ code: 'repeat_main', text: `Same main ingredient (${best.a.mainKey}) as a nearby meal` })
      else if (dayMeals.length > 0) reasons.push({ code: 'variety', text: 'Different main ingredient from nearby meals' })
      if (bestParts.tagRepeat < 0) reasons.push({ code: 'repeat_tag', text: 'Shares a tag with a nearby meal' })
      if (rank > 0) reasons.push({ code: 'seeded_pick', text: `Seeded pick: ranked ${rank + 1} of the best ${top.length}` })
      if (isRelaxed) {
        reasons.push({
          code: 'repeat_fallback',
          text: `Repeats a recipe from ${plural(chosen.gap, 'day')} away because no other recipe was eligible`,
        })
        warn({ code: 'repeat_relaxed', message: `"${best.a.recipe.title}" repeats within ${plural(noRepeat, 'day')} on ${date} (${slot}): no other recipe was eligible.`, date, slot, recipeId: best.id })
      }
      noteUsed(usedIdx, day)
      notePerishables(best.a, day)
      noteUnparseable(best.a)
      addUse(best.id, day)
      sources.push({ coverage, scale: scaleFor(best.a), locked: false })
      outSlots.push({ date, slot, recipeId: best.id, source: 'planned', reasons, score: bestParts, coverage })
    }
  }

  if (emptyCount > 0 && candidates.length > 0) {
    warn({ code: 'slots_empty', message: `${plural(emptyCount, 'slot')} could not be filled; each empty slot says why.` })
  }

  const shoppingList = buildShoppingList(sources.filter((s) => includeLocked || !s.locked))
  return { slots: outSlots, shoppingList, warnings, excluded, seed, plannerVersion: PLANNER_VERSION }
}
