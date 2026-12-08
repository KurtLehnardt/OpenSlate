import { containsWords, createAnalyzer, normalizeTag, type AnalyzedRecipe } from './analyze'
import { dateRange, dayNumber, isWeekday, MAX_PLAN_DAYS } from './dates'
import { keyedRandom } from './rng'
import { buildShoppingList, type ShoppingSource } from './shopping'
import { normalizeIngredientName } from '../ingredients'
import {
  PLAN_SLOTS,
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
export const PLANNER_VERSION = 1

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
 *   jitter      +0 to 0.2, seeded and keyed by (seed, date, slot, recipe id)
 */
export const DEFAULT_WEIGHTS: Readonly<ScoreWeights> = Object.freeze({
  pantry: 3,
  expiring: 1.5,
  favorite: 1,
  ratingPerStar: 0.25,
  recency: 0.5,
  mainRepeat: 1.5,
  tagRepeat: 1,
  jitter: 0.2,
  expiryHorizonDays: 5,
  recencyHorizonDays: 14,
})

export const DEFAULT_NO_REPEAT_DAYS = 7

/** Tags that say nothing about variety: meal slots, diets and effort. */
export const NON_VARIETY_TAGS: ReadonlySet<string> = new Set([
  ...PLAN_SLOTS,
  'vegetarian', 'vegan', 'pescatarian', 'gluten-free', 'dairy-free', 'nut-free', 'egg-free', 'low-carb', 'keto',
  'paleo', 'halal', 'kosher', 'healthy', 'quick', 'easy', 'kid-friendly', 'budget', 'meal-prep',
])

type Fail = 'excluded_id' | 'tag_excluded' | 'include_tags' | 'ingredient_excluded' | 'slot_fit' | 'prep_time' | 'repeat'

interface Candidate {
  a: AnalyzedRecipe
  id: string
  /** Static (slot independent) failure, or null. */
  staticFail: Fail | null
  /** Slots the recipe fits. */
  fits: Record<PlanSlot, boolean>
  varietyTags: string[]
  prep: number | null
  rating: number
}

interface Meal {
  mainKey: string
  varietyTags: readonly string[]
}

function mergeWeights(w: Partial<ScoreWeights> | undefined): ScoreWeights {
  const out = { ...DEFAULT_WEIGHTS }
  if (w) {
    for (const k of Object.keys(out) as Array<keyof ScoreWeights>) {
      const v = w[k]
      if (typeof v === 'number' && Number.isFinite(v)) out[k] = v
    }
  }
  return out
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function emptyPlan(input: PlanInput, warnings: PlanWarning[]): MealPlan {
  return { slots: [], shoppingList: [], warnings, seed: input?.seed, plannerVersion: PLANNER_VERSION }
}

function fitsSlots(tags: ReadonlySet<string>): Record<PlanSlot, boolean> {
  let any = false
  for (const s of PLAN_SLOTS) if (tags.has(s)) any = true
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
  ingredient_excluded: (n) => `${n} with an excluded ingredient`,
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
 * dinner, snack within a date. Each slot takes the eligible recipe with the
 * best score (see DEFAULT_WEIGHTS), ties going to the lower recipe id.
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
  const weights = mergeWeights(input.options?.weights)
  const enforceSlotFit = input.options?.enforceSlotFit !== false
  const allowRepeatFallback = input.options?.allowRepeatFallback !== false
  const constraints = input.constraints ?? {}

  // --- dates and slots
  const startDay = dayNumber(input.startDate)
  const endDay = dayNumber(input.endDate)
  if (startDay === null || endDay === null) {
    return emptyPlan(input, [{ code: 'invalid_input', message: 'startDate and endDate must be real YYYY-MM-DD dates.' }])
  }
  if (endDay < startDay) {
    return emptyPlan(input, [{ code: 'invalid_input', message: 'endDate is before startDate.' }])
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

  // --- recipes (deduplicated by id, sorted by id so input order never matters)
  const analyzer = createAnalyzer(Array.isArray(input.pantry) ? input.pantry : [], input.options?.parseCache)
  const byId = new Map<string, PlannerRecipe>()
  for (const r of Array.isArray(input.recipes) ? input.recipes : []) {
    if (!r || typeof r.id !== 'string' || r.id === '') continue
    if (byId.has(r.id)) {
      warn({ code: 'duplicate_recipe_id', message: `Recipe id "${r.id}" appears twice; the first one is used.`, recipeId: r.id })
      continue
    }
    byId.set(r.id, r)
  }
  const sortedIds = [...byId.keys()].sort(compare)

  const includeTags = (constraints.includeTags ?? []).map(normalizeTag).filter(Boolean)
  const excludeTags = new Set((constraints.excludeTags ?? []).map(normalizeTag).filter(Boolean))
  const excludeIds = new Set(constraints.excludeRecipeIds ?? [])
  const excludeIngredientWords = (constraints.excludeIngredients ?? [])
    .map((n) => normalizeIngredientName(n))
    .filter(Boolean)
    .map((k) => k.split(' '))
  const maxPrep =
    typeof constraints.maxWeekdayPrepMinutes === 'number' && Number.isFinite(constraints.maxWeekdayPrepMinutes)
      ? constraints.maxWeekdayPrepMinutes
      : null
  const neutralTags = new Set([...NON_VARIETY_TAGS, ...includeTags])

  const candidates: Candidate[] = []
  const candidateById = new Map<string, Candidate>()
  for (const id of sortedIds) {
    const recipe = byId.get(id)!
    const a = analyzer.analyzeRecipe(recipe)
    let staticFail: Fail | null = null
    if (excludeIds.has(id)) staticFail = 'excluded_id'
    else if (a.tags.size > 0 && [...a.tags].some((t) => excludeTags.has(t))) staticFail = 'tag_excluded'
    else if (includeTags.some((t) => !a.tags.has(t))) staticFail = 'include_tags'
    else if (
      excludeIngredientWords.length > 0 &&
      a.lines.some((l) => excludeIngredientWords.some((w) => containsWords(l.keyWords, w)))
    ) {
      staticFail = 'ingredient_excluded'
    }
    const rating = typeof recipe.rating === 'number' && Number.isFinite(recipe.rating) ? Math.min(5, Math.max(1, recipe.rating)) : 3
    const c: Candidate = {
      a,
      id,
      staticFail,
      fits: enforceSlotFit ? fitsSlots(a.tags) : { breakfast: true, lunch: true, dinner: true, snack: true },
      varietyTags: [...a.tags].filter((t) => !neutralTags.has(t)),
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
  const locked = new Map<string, string>() // `${day}|${slot}` -> recipeId
  for (const p of constraints.alreadyPlanned ?? []) {
    const day = dayNumber(p?.date)
    if (day === null || !(PLAN_SLOTS as readonly string[]).includes(p.slot) || typeof p.recipeId !== 'string') {
      warn({ code: 'invalid_input', message: 'An alreadyPlanned entry is malformed and was ignored.' })
      continue
    }
    const k = `${day}|${p.slot}`
    if (locked.has(k)) continue
    locked.set(k, p.recipeId)
    addUse(p.recipeId, day)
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
  const outSlots: PlannedSlot[] = []
  const sources: Array<ShoppingSource & { locked: boolean }> = []
  const unparseableWarned = new Set<string>()
  let emptyCount = 0
  const horizon = weights.expiryHorizonDays

  const scaleFor = (a: AnalyzedRecipe): number => (scaleTo !== null && a.servings !== null ? scaleTo / a.servings : 1)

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
      if (lockedId !== undefined) {
        const c = candidateById.get(lockedId)
        const reasons: PlanReason[] = [{ code: 'locked', text: 'Already planned' }]
        const entry: PlannedSlot = { date, slot, recipeId: lockedId, source: 'locked', reasons }
        if (c) {
          const { coverage, usedPantry: used } = analyzer.coverageAt(c.a, day)
          entry.coverage = coverage
          for (const i of used) usedPantry.add(i)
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

      // Hard filters, scoring and selection in one pass.
      const tally: Partial<Record<Fail, number>> = {}
      const bump = (f: Fail) => {
        tally[f] = (tally[f] ?? 0) + 1
      }
      const dayMeals: Meal[] = []
      for (let d = day - 1; d <= day + 1; d++) {
        const m = meals.get(d)
        if (m) for (const x of m) dayMeals.push(x)
      }

      let best: Candidate | null = null
      let bestScore = -Infinity
      let bestParts: ScoreBreakdown | null = null
      let bestGap = 0
      let relaxedBest: Candidate | null = null
      let relaxedScore = -Infinity
      let relaxedParts: ScoreBreakdown | null = null
      let relaxedGap = -1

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
        const jitter = weights.jitter * keyedRandom(seed, `${date}|${slot}|${c.id}`)
        const total = pantry + expiring + favorite + rating + recency + mainRepeat + tagRepeat + jitter
        const parts: ScoreBreakdown = { total, pantry, expiring, favorite, rating, recency, mainRepeat, tagRepeat, jitter }

        if (repeatBlocked) {
          // Fallback pool: the recipe whose nearest use is farthest away, then the best score.
          if (gap > relaxedGap || (gap === relaxedGap && total > relaxedScore)) {
            relaxedBest = c
            relaxedScore = total
            relaxedParts = parts
            relaxedGap = gap
          }
        } else if (total > bestScore) {
          // Candidates run in id order, so a tie keeps the lower id.
          best = c
          bestScore = total
          bestParts = parts
          bestGap = gap
        }
      }

      let relaxed = false
      if (best === null && relaxedBest !== null) {
        best = relaxedBest
        bestParts = relaxedParts
        bestGap = relaxedGap
        relaxed = true
      }

      if (best === null || bestParts === null) {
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

      const { coverage, usedPantry: usedIdx } = analyzer.coverageAt(best.a, day)
      const reasons: PlanReason[] = []
      const required = coverage.covered.length + coverage.missing.length
      if (required > 0) {
        reasons.push({ code: 'pantry_coverage', text: `Pantry covers ${coverage.covered.length} of ${required} ingredients` })
      }
      const expiringNames: string[] = []
      coverage.covered.forEach((l, k) => {
        if (l.expiresInDays !== null && l.expiresInDays <= horizon && !usedPantry.has(usedIdx[k]) && !expiringNames.includes(l.pantryItem)) {
          expiringNames.push(`${l.pantryItem} (${l.expiresInDays === 0 ? 'expires that day' : `expires in ${plural(l.expiresInDays, 'day')}`})`)
        }
      })
      if (expiringNames.length > 0) reasons.push({ code: 'expiring', text: `Uses ${expiringNames.slice(0, 3).join(', ')}` })
      if (best.a.recipe.favorite === true) reasons.push({ code: 'favorite', text: 'A favorite' })
      if (best.rating >= 4) reasons.push({ code: 'rating', text: `Rated ${best.rating} of 5` })
      if (bestGap === Infinity || bestGap >= weights.recencyHorizonDays) reasons.push({ code: 'recency', text: 'Not eaten lately' })
      if (bestParts.mainRepeat < 0) reasons.push({ code: 'repeat_main', text: `Same main ingredient (${best.a.mainKey}) as a nearby meal` })
      else if (dayMeals.length > 0) reasons.push({ code: 'variety', text: 'Different main ingredient from nearby meals' })
      if (bestParts.tagRepeat < 0) reasons.push({ code: 'repeat_tag', text: 'Shares a tag with a nearby meal' })
      if (relaxed) {
        reasons.push({
          code: 'repeat_fallback',
          text: `Repeats a recipe from ${plural(bestGap, 'day')} away because no other recipe was eligible`,
        })
        warn({ code: 'repeat_relaxed', message: `"${best.a.recipe.title}" repeats within ${plural(noRepeat, 'day')} on ${date} (${slot}): no other recipe was eligible.`, date, slot, recipeId: best.id })
      }
      for (const i of usedIdx) {
        const e = analyzer.expiresDayOf(i)
        if (e !== null && e - day <= horizon) usedPantry.add(i)
      }
      noteUnparseable(best.a)
      addUse(best.id, day)
      sources.push({ coverage, scale: scaleFor(best.a), locked: false })
      outSlots.push({ date, slot, recipeId: best.id, source: 'planned', reasons, score: bestParts, coverage })
    }
  }

  if (emptyCount > 0 && candidates.length > 0) {
    warn({ code: 'slots_empty', message: `${plural(emptyCount, 'slot')} could not be filled; each empty slot says why.` })
  }

  const includeLocked = input.options?.includeAlreadyPlannedInShoppingList === true
  const shoppingList = buildShoppingList(sources.filter((s) => includeLocked || !s.locked))
  return { slots: outSlots, shoppingList, warnings, seed, plannerVersion: PLANNER_VERSION }
}
