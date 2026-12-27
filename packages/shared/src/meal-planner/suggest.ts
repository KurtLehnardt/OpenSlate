import { ingredientStorageKey, normalizeIngredientName } from '../ingredients'
import { createAnalyzer, createParseCache, normalizeTag, type AnalyzedRecipe, type Analyzer, type ParseCache } from './analyze'
import { dayNumber, dayToDate, isWeekday } from './dates'
import {
  cachedFoodRules,
  cachedWhyLeftOut,
  createFoodRuleCache,
  fitsSlots,
  recipesById,
  resolveNoRepeatDays,
  type FoodConstraints,
  type FoodRuleCache,
  type VersionedRecipe,
} from './eligibility'
import { NON_VARIETY_TAGS } from './planner'
import { EXPIRY_SENTENCE_DAYS, ideaSentences, OFTEN_TIMES, toBuyText, type Sentence } from './reasons'
import type { Steps } from './steps'
import { PLAN_SLOTS, type DateString, type ExcludedRecipe, type PlannerConstraints, type PlannerPantryItem, type PlanSlot } from './types'

/**
 * Recipe suggestions from the family's own data (docs/specs/recipe-ideas.md, section 4).
 * Pure: no clock, no random number, no network, no model. The same input gives the same
 * ideas in the same order on every device, whatever order its lists arrive in.
 */

/** The points of section 4.3. */
export const SUGGEST_POINTS = Object.freeze({
  /** For having everything. */
  stock: 3,
  /** For using up items that expire: full from a sum of urgencies of 2. */
  expiring: 1.5,
  /** For not having been made for `RESTED_DAYS`. */
  rested: 1,
  /** Instead of `rested` for a recipe that was never made: below a proven one that rested, above one made two weeks ago. */
  neverMade: 0.7,
  favorite: 1,
  /** Instead of `favorite`, for a recipe made `OFTEN_TIMES` times in 180 days. */
  often: 0.5,
  cuisine: 0.75,
  quick: 0.3,
  tooLate: -1,
  sameMain: -1.5,
  sameKind: -1,
  /** For using every chosen ingredient. */
  chosen: 2,
})

/** An item that expires at most this many days after the meal earns `expiring` points. */
const EXPIRY_DAYS = 5
const RESTED_DAYS = 28
/** What a line counts when nearly every kitchen has it, so a recipe does not win because the family owns salt. */
const BASIC_WEIGHT = 0.25
/** Fewer items than this that are neither staples nor expired: the pantry is not in use. */
export const MIN_PANTRY_ITEMS = 5
/** Below this many ideas the no-repeat window gives way. */
export const MIN_IDEAS = 3
/** Ideas for "What can I make?" when no limit is given. */
const CHOSEN_LIMIT = 10
/** A recipe planned this many days ahead is not suggested. */
const PLANNED_DAYS = 7
/** 14:00: from here on it is too late for the slow cooker tonight. */
export const TOO_LATE_MINUTE = 14 * 60
/** 20:00: from here on the suggestion is for tomorrow. */
export const TOMORROW_MINUTE = 20 * 60

/** Water, ice, salt, pepper and cooking oil, as match keys. */
const BASIC_INGREDIENTS: ReadonlySet<string> = new Set(
  [
    'water', 'cold water', 'hot water', 'warm water', 'lukewarm water', 'boiling water', 'ice water', 'ice', 'ice cube', 'crushed ice',
    'salt', 'pepper', 'black pepper', 'ground pepper', 'ground black pepper', 'white pepper', 'ground white pepper',
    'salt and pepper', 'salt & pepper', 'salt and black pepper', 'salt and ground black pepper',
    'oil', 'cooking oil', 'neutral oil', 'olive oil', 'vegetable oil', 'canola oil', 'rapeseed oil', 'sunflower oil', 'corn oil', 'grapeseed oil', 'cooking spray',
  ].map((n) => normalizeIngredientName(n)),
)

// --- the interface ----------------------------------------------------------------------------------------------

/** When a recipe was on the table. A planned meal counts as made. */
export interface RecipeHistory {
  recipeId: string
  /** The latest past date, or null for never. */
  lastMade?: DateString | null
  /** Meals in the last 180 days. */
  timesMade?: number
  /** Dates from today on that it is planned for. */
  upcoming?: readonly DateString[]
}

export interface SuggestInput {
  recipes: readonly VersionedRecipe[]
  /** Every pantry item, the staples too. */
  pantry: readonly PlannerPantryItem[]
  /** What the household always has: the names in the meal settings and the pantry items marked as staples. */
  staples?: readonly string[]
  /** The household's date today. */
  today: DateString
  /** Minutes since midnight, 0 to 1439. Without it, no time of day matters. */
  minuteOfDay?: number | null
  /** The day of the meal. Default: today. */
  date?: DateString
  /** Default: dinner. */
  slot?: PlanSlot
  history?: readonly RecipeHistory[]
  /** The same constraints the planner gets. */
  constraints?: FoodConstraints & Pick<PlannerConstraints, 'noRepeatDays'>
  preferredCuisines?: readonly string[]
  /** "Not tonight": gone until tomorrow. */
  dismissedRecipeIds?: readonly string[]
  /**
   * "What can I make?": the ingredients somebody chose. They count as on hand, only recipes that
   * use at least one are listed, and the no-repeat window removes nothing, because the person asked.
   */
  chosen?: readonly string[]
  /**
   * Whether a chosen name is close to an ingredient that it does not cover ("chicken" and
   * "chicken thighs"). A close match counts half and never counts as on hand. Without it only
   * exact matches count.
   */
  closeMatch?: (chosen: string, ingredient: string) => boolean
  /** Most ideas returned. Default 3, or 10 with `chosen`. */
  limit?: number
}

/** The points a recipe got, rounded to six decimals. */
export interface SuggestParts {
  stock: number
  expiring: number
  rested: number
  liked: number
  cuisine: number
  quick: number
  tooLate: number
  sameMain: number
  sameKind: number
  chosen: number
}

export interface Suggestion {
  recipeId: string
  title: string
  /** The sum of `parts`: what the recipe is worth by itself. */
  score: number
  parts: SuggestParts
  /** What it lost because an idea above it is like it. The place in the list follows from `score + listPenalty`. */
  listPenalty: number
  /** On hand and needed, counted as the recipe screen does (`markRecipeStock`). Null when the pantry is not in use or no ingredient is readable. */
  stock: { have: number; total: number } | null
  /** Names of the ingredients to buy, each once. Empty when `stock` is null. */
  missing: string[]
  /** At most two sentences. */
  sentences: Sentence[]
  /** "To buy: chicken broth, lemon.", when one to three things are missing. */
  toBuy: string | null
  /** Chosen ingredients that are only close to one of this recipe: "Needs chicken thighs. You said chicken." */
  closeMatches: Array<{ chosen: string; ingredient: string }>
  /** It is here only because the no-repeat window was relaxed. */
  relaxed: boolean
}

export interface LeftOutRecipe {
  recipeId: string
  /** The planner's codes, and: not for this meal, planned already, inside the no-repeat window, dismissed, uses none of the chosen ingredients. */
  code: ExcludedRecipe['code'] | 'slot_fit' | 'planned' | 'repeat' | 'dismissed' | 'not_chosen'
  reason: string
}

/** Why there are no ideas (section 4.6). `none_left`: a mix of reasons, or everything is planned already or is not for this meal. */
export type EmptyReason = 'no_recipes' | 'food_settings' | 'dismissed' | 'not_chosen' | 'none_left' | 'error'

export interface SuggestResult {
  /** Best first. */
  ideas: Suggestion[]
  /** Every recipe that a rule removed, sorted by id. */
  leftOut: LeftOutRecipe[]
  /** At least one idea is from inside the no-repeat window. */
  relaxed: boolean
  /** Null when there are ideas. */
  empty: EmptyReason | null
  /** False when the pantry is not in use: stock and expiry then count for nothing and are not mentioned. */
  pantryInUse: boolean
  /** What went wrong, for the log. There are no ideas then. */
  error?: string
}

/**
 * What the caller keeps between calculations: parsed lines, the results of the food rules (by
 * recipe id, `updatedAt` and food settings) and the keys of the pantry names. Memory only.
 */
export interface SuggestCache {
  lines: ParseCache
  food: FoodRuleCache
  names: Map<string, string>
}

export function createSuggestCache(): SuggestCache {
  return { lines: createParseCache(), food: createFoodRuleCache(), names: new Map() }
}

/** A calculation that can be spread over several frames. */
export interface SuggestJob {
  /** Do one small piece. True while there is more to do. */
  step(): boolean
  /** The result, or null until `step` has returned false. */
  result(): SuggestResult | null
}

/**
 * The best recipes for one meal, with the reasons. Never throws: when something is wrong the
 * result has no ideas, and `error` says why.
 */
export function suggestMeals(input: SuggestInput, cache?: SuggestCache): SuggestResult {
  const job = startSuggestMeals(input, cache)
  while (job.step());
  return job.result()!
}

/** `suggestMeals` in small pieces: call `step` until it returns false, and look at the clock between the calls. */
export function startSuggestMeals(input: SuggestInput, cache: SuggestCache = createSuggestCache()): SuggestJob {
  const steps = suggest(input, cache)
  let result: SuggestResult | null = null
  return {
    step() {
      if (result !== null) return false
      try {
        const step = steps.next()
        if (!step.done) return true
        result = step.value
      } catch (error) {
        result = { ideas: [], leftOut: [], relaxed: false, empty: 'error', pantryInUse: false, error: error instanceof Error ? error.message : String(error) }
      }
      return false
    },
    result: () => result,
  }
}

/**
 * The day "Suggested for tonight" is about: today until 20:00, then tomorrow; a day whose dinner
 * is planned is passed over. Null when both are planned or the meal category is hidden.
 */
export function suggestionDay(input: {
  today: DateString
  minuteOfDay: number
  /** Dates that have this meal already. */
  planned: readonly DateString[]
  hidden?: boolean
}): { date: DateString; when: 'today' | 'tomorrow' } | null {
  const today = dayNumber(input.today)
  if (today === null || input.hidden === true) return null
  const planned = new Set(input.planned.map(dayNumber))
  if (input.minuteOfDay < TOMORROW_MINUTE && !planned.has(today)) return { date: dayToDate(today), when: 'today' }
  return planned.has(today + 1) ? null : { date: dayToDate(today + 1), when: 'tomorrow' }
}

// --- the calculation --------------------------------------------------------------------------------------------

interface Candidate {
  id: string
  recipe: VersionedRecipe
  a: AnalyzedRecipe
  kinds: string[]
  cuisine: string | null
  /** Days from the last time to the meal, or null for never. */
  gap: number | null
  score: number
  parts: SuggestParts
  stock: Stock
  chosen: ChosenUse
}

const round = (x: number): number => Math.round(x * 1e6) / 1e6

/** Text entries, trimmed, in one order. */
function names(list: readonly string[] | undefined): string[] {
  return (list ?? []).filter((n): n is string => typeof n === 'string' && n.trim() !== '').map((n) => n.trim()).sort()
}

/** Higher first, then the lower title, then the lower id. */
function byRank(x: Candidate, y: Candidate, xPenalty = 0, yPenalty = 0): number {
  const diff = round(y.score + yPenalty) - round(x.score + xPenalty)
  if (diff !== 0) return diff
  if (x.a.titleKey !== y.a.titleKey) return x.a.titleKey < y.a.titleKey ? -1 : 1
  return x.id < y.id ? -1 : 1
}

function* suggest(input: SuggestInput, cache: SuggestCache): Steps<SuggestResult> {
  const today = dayNumber(input.today)
  const day = input.date === undefined ? today : dayNumber(input.date)
  if (today === null || day === null) throw new Error('today and date must be real YYYY-MM-DD dates')
  const slot = input.slot ?? 'dinner'
  if (!(PLAN_SLOTS as readonly string[]).includes(slot)) throw new Error(`unknown meal "${String(slot)}"`)
  const constraints = input.constraints ?? {}
  const noRepeat = resolveNoRepeatDays(constraints.noRepeatDays)

  // The lists are sorted, so that not even the wording of a reason depends on their order.
  const rules = yield* cachedFoodRules(
    { ...constraints, includeTags: sorted(constraints.includeTags), excludeTags: sorted(constraints.excludeTags), excludeIngredients: sorted(constraints.excludeIngredients) },
    cache.food,
  )
  const foodResults = cache.food.results

  // --- what is on hand. Staples and chosen ingredients go into the analyzer as pantry items: comparing them line by line is 15 times slower.
  const key = (name: string): string => {
    let k = cache.names.get(name)
    if (k === undefined) cache.names.set(name, (k = ingredientStorageKey(name)))
    return k
  }
  const pantry = (input.pantry ?? []).filter((p) => p && typeof p.name === 'string')
  const staples = names(input.staples)
  const chosen: string[] = []
  for (const name of names(input.chosen)) if (key(name) !== '' && !chosen.some((c) => key(c) === key(name))) chosen.push(name)
  const always = [...staples, ...chosen]
  let n = 0
  for (const name of [...pantry.map((p) => p.name), ...always]) {
    key(name)
    if (++n % 16 === 0) yield
  }
  const stapleKeys = new Set(staples.map(key))
  const good = pantry.filter((p) => key(p.name) !== '' && (dayNumber(p.expiresOn) ?? day) >= day)
  const counted = good.filter((p) => !stapleKeys.has(key(p.name))).length
  const pantryInUse = counted >= MIN_PANTRY_ITEMS || chosen.length > 0
  const analyzer = createAnalyzer(pantryInUse ? [...pantry, ...always.map((name) => ({ name }))] : [], cache.lines, key)
  const notOnlyStaples = new Set([...good.map((p) => p.name), ...chosen])
  yield
  const chosenAnalyzer = chosen.length > 0 ? createAnalyzer(chosen.map((name) => ({ name })), cache.lines, key) : null

  // --- the past and the coming days
  const history = mergeHistory(input.history ?? [])
  yield

  // --- read every recipe. All of them, because one that is left out may be yesterday's dinner.
  const { byId } = recipesById(input.recipes)
  const cuisines = [...new Set((input.preferredCuisines ?? []).map(normalizeTag).filter(Boolean))].sort()
  const neutral = new Set([...NON_VARIETY_TAGS, 'favorite', ...rules.includeTags, ...cuisines])
  const kindsOf = (a: AnalyzedRecipe) => [...a.tags].filter((t) => !neutral.has(t))
  const dismissed = new Set(input.dismissedRecipeIds ?? [])
  const leftOut: LeftOutRecipe[] = []
  const nearby: Array<Pick<Candidate, 'a' | 'kinds'>> = []
  const passed: Array<{ id: string; recipe: VersionedRecipe; a: AnalyzedRecipe; gap: number | null }> = []
  const ids = [...byId.keys()].sort()
  for (const id of ids) {
    const given = byId.get(id)!
    const recipe = Array.isArray(given.tags) ? { ...given, tags: sorted(given.tags) } : given
    // A new line takes much longer than one that was seen before, so there is a stop after every second one.
    if (Array.isArray(recipe.ingredients)) {
      let fresh = 0
      for (const line of recipe.ingredients) {
        if (typeof line !== 'string') continue
        if (!cache.lines.has(line) && ++fresh % 2 === 0) yield
        analyzer.analyzeLine(line)
      }
    }
    const a = analyzer.analyzeRecipe(recipe)
    const past = history.get(id)
    if (past && (near(past.lastMade, day) || past.upcoming.some((d) => near(d, day)))) nearby.push({ a, kinds: kindsOf(a) })

    const food = cachedWhyLeftOut(id, recipe, a, rules, analyzer, foodResults)
    if (food !== null) leftOut.push(food)
    else if (!fitsSlots(a.tags)[slot]) leftOut.push({ recipeId: id, code: 'slot_fit', reason: `Not for ${slot}` })
    else if (past?.upcoming.some((d) => d >= today && d <= day + PLANNED_DAYS)) leftOut.push({ recipeId: id, code: 'planned', reason: 'Planned already' })
    else if (dismissed.has(id)) leftOut.push({ recipeId: id, code: 'dismissed', reason: 'Dismissed today' })
    else passed.push({ id, recipe, a, gap: past?.lastMade == null ? null : Math.max(0, day - past.lastMade) })
    yield
  }

  // --- score
  const quickDay = isWeekday(day)
  const tooLate = day === today && slot === 'dinner' && typeof input.minuteOfDay === 'number' && input.minuteOfDay >= TOO_LATE_MINUTE
  const fresh: Candidate[] = []
  const repeats: Candidate[] = []
  for (const { id, recipe, a, gap } of passed) {
    const use = chosenUse(a, chosen, chosenAnalyzer, input.closeMatch)
    if (chosen.length > 0 && use.points === 0) {
      leftOut.push({ recipeId: id, code: 'not_chosen', reason: 'Uses none of the chosen ingredients' })
      continue
    }
    const stock = stockOf(a, day, analyzer, notOnlyStaples)
    const times = history.get(id)?.timesMade ?? 0
    const kinds = kindsOf(a)
    const cuisine = cuisines.find((c) => a.tags.has(c)) ?? null
    const parts: SuggestParts = {
      stock: pantryInUse && stock.weight > 0 ? SUGGEST_POINTS.stock * (stock.weightOnHand / stock.weight) : 0,
      expiring: SUGGEST_POINTS.expiring * Math.min(1, stock.urgency / 2),
      rested: gap === null ? SUGGEST_POINTS.neverMade : SUGGEST_POINTS.rested * Math.min(1, gap / RESTED_DAYS),
      liked: isFavorite(recipe, a) ? SUGGEST_POINTS.favorite : SUGGEST_POINTS.often * Math.min(1, times / OFTEN_TIMES),
      cuisine: cuisine !== null ? SUGGEST_POINTS.cuisine : 0,
      quick: quickDay && a.tags.has('quick') ? SUGGEST_POINTS.quick : 0,
      tooLate: tooLate && a.tags.has('slow-cooker') ? SUGGEST_POINTS.tooLate : 0,
      ...likeness(a.mainKey, kinds, nearby),
      chosen: chosen.length > 0 ? SUGGEST_POINTS.chosen * (use.points / chosen.length) : 0,
    }
    let score = 0
    for (const part of Object.keys(parts) as Array<keyof SuggestParts>) {
      parts[part] = round(parts[part])
      score += parts[part]
    }
    const c: Candidate = { id, recipe, a, kinds, cuisine, gap, score: round(score), parts, stock, chosen: use }
    if (chosen.length === 0 && insideWindow(gap, noRepeat)) repeats.push(c)
    else fresh.push(c)
    yield
  }

  // --- fill the list one by one, so that three ideas are three different dinners
  const limit = typeof input.limit === 'number' && Number.isFinite(input.limit) ? Math.max(0, Math.floor(input.limit)) : chosen.length > 0 ? CHOSEN_LIMIT : MIN_IDEAS
  const picked: Array<{ c: Candidate; listPenalty: number; relaxed: boolean }> = []
  const left = new Set(fresh)
  while (picked.length < limit && left.size > 0) {
    let best: { c: Candidate; listPenalty: number } | null = null
    for (const c of left) {
      const like = likeness(c.a.mainKey, c.kinds, picked.map((p) => p.c))
      const listPenalty = like.sameMain + like.sameKind
      if (best === null || byRank(c, best.c, listPenalty, best.listPenalty) < 0) best = { c, listPenalty }
    }
    left.delete(best!.c)
    picked.push({ ...best!, relaxed: false })
    yield
  }
  // Too few: the window gives way, and nothing else does. The recipe made longest ago comes first.
  repeats.sort((x, y) => y.gap! - x.gap! || byRank(x, y))
  for (const c of repeats) {
    if (picked.length < Math.min(limit, MIN_IDEAS)) picked.push({ c, listPenalty: 0, relaxed: true })
    else leftOut.push({ recipeId: c.id, code: 'repeat', reason: `Made less than ${noRepeat} days before` })
  }
  leftOut.sort((x, y) => (x.recipeId < y.recipeId ? -1 : 1))
  if (cache.food.results === foodResults) for (const id of [...foodResults.keys()]) if (!byId.has(id)) foodResults.delete(id)

  const ideas = picked.map(({ c, listPenalty, relaxed }): Suggestion => {
    const stock = pantryInUse && c.stock.total > 0 ? { have: c.stock.have, total: c.stock.total } : null
    const missing = stock === null ? [] : c.stock.missing
    const lastMade = history.get(c.id)?.lastMade ?? null
    return {
      recipeId: c.id,
      title: c.recipe.title,
      score: c.score,
      parts: c.parts,
      listPenalty,
      stock,
      missing,
      sentences: ideaSentences({
        today,
        stock,
        expiring: c.stock.expiring,
        favorite: isFavorite(c.recipe, c.a),
        lastMadeDay: lastMade,
        insideWindow: insideWindow(c.gap, noRepeat),
        timesMade: history.get(c.id)?.timesMade ?? 0,
        cuisine: c.cuisine,
      }),
      toBuy: toBuyText(missing),
      closeMatches: c.chosen.close,
      relaxed,
    }
  })
  return { ideas, leftOut, relaxed: ideas.some((i) => i.relaxed), empty: ideas.length > 0 ? null : emptyReason(ids.length, leftOut), pantryInUse }
}

/** A copy in one fixed order. What is not a list is passed on as it is: the food rules must see it, not lose it. */
function sorted<T>(list: T): T {
  return Array.isArray(list) ? ([...list].sort() as T) : list
}

function isFavorite(recipe: VersionedRecipe, a: AnalyzedRecipe): boolean {
  return recipe.favorite === true || a.tags.has('favorite')
}

const insideWindow = (gap: number | null, noRepeat: number): boolean => gap !== null && gap < noRepeat

const near = (x: number | null, day: number): boolean => x !== null && Math.abs(x - day) <= 1

interface Past {
  lastMade: number | null
  timesMade: number
  upcoming: number[]
}

/** The history by recipe. Two entries for one recipe are read as one. */
function mergeHistory(history: readonly RecipeHistory[]): Map<string, Past> {
  const out = new Map<string, Past>()
  for (const h of history) {
    if (!h || typeof h.recipeId !== 'string') continue
    const past = out.get(h.recipeId) ?? { lastMade: null, timesMade: 0, upcoming: [] }
    const last = dayNumber(h.lastMade)
    if (last !== null && (past.lastMade === null || last > past.lastMade)) past.lastMade = last
    if (typeof h.timesMade === 'number' && h.timesMade > past.timesMade) past.timesMade = h.timesMade
    for (const date of h.upcoming ?? []) {
      const d = dayNumber(date)
      if (d !== null) past.upcoming.push(d)
    }
    out.set(h.recipeId, past)
  }
  return out
}

interface Stock {
  /** As the recipe screen counts (`markRecipeStock`): an optional line only when the pantry has it. A staple is not enough, and a missing one is not to buy. */
  have: number
  total: number
  missing: string[]
  weight: number
  weightOnHand: number
  urgency: number
  /** The item to use first, when it expires within `EXPIRY_SENTENCE_DAYS` of the meal. */
  expiring: { name: string; day: number } | null
}

/** `notOnlyStaples`: the names of the pantry items that are still good, and the chosen ingredients. */
function stockOf(a: AnalyzedRecipe, day: number, analyzer: Analyzer, notOnlyStaples: ReadonlySet<string>): Stock {
  const out: Stock = { have: 0, total: 0, missing: [], weight: 0, weightOnHand: 0, urgency: 0, expiring: null }
  const missingKeys = new Set<string>()
  const used = new Set<number>()
  for (const line of a.lines) {
    if (line.unparseable) continue
    if (line.optional) {
      if (line.coverers.some((i) => notOnlyStaples.has(analyzer.nameOf(i)))) {
        out.have++
        out.total++
      }
      continue
    }
    const item = analyzer.usableCoverer(line, day)
    const weight = BASIC_INGREDIENTS.has(line.key) ? BASIC_WEIGHT : 1
    out.total++
    out.weight += weight
    if (item < 0) {
      if (!missingKeys.has(line.key)) out.missing.push(line.parsed.item)
      missingKeys.add(line.key)
      continue
    }
    out.have++
    out.weightOnHand += weight
    const expires = analyzer.expiresDayOf(item)
    if (expires === null || expires - day > EXPIRY_DAYS || used.has(item)) continue
    used.add(item)
    out.urgency += 1 - (expires - day) / (EXPIRY_DAYS + 1)
  }
  // The analyzer numbers its items by expiry, so the lowest number is the one to use first.
  if (used.size > 0) {
    const first = Math.min(...used)
    const expires = analyzer.expiresDayOf(first)!
    if (expires - day <= EXPIRY_SENTENCE_DAYS) out.expiring = { name: analyzer.nameOf(first), day: expires }
  }
  return out
}

/** The points a recipe loses for being like one of `others`: once for the main ingredient, once for a shared kind. */
function likeness(mainKey: string, kinds: readonly string[], others: ReadonlyArray<Pick<Candidate, 'a' | 'kinds'>>): Pick<SuggestParts, 'sameMain' | 'sameKind'> {
  return {
    sameMain: mainKey !== '' && others.some((o) => o.a.mainKey === mainKey) ? SUGGEST_POINTS.sameMain : 0,
    sameKind: others.some((o) => kinds.some((k) => o.kinds.includes(k))) ? SUGGEST_POINTS.sameKind : 0,
  }
}

interface ChosenUse {
  /** 1 for each chosen ingredient the recipe uses, 0.5 for a close match. */
  points: number
  close: Array<{ chosen: string; ingredient: string }>
}

/** Which chosen ingredients a recipe uses. An optional ingredient counts: a garnish uses up the parsley too. */
function chosenUse(a: AnalyzedRecipe, chosen: readonly string[], chosenAnalyzer: Analyzer | null, closeMatch: SuggestInput['closeMatch']): ChosenUse {
  const out: ChosenUse = { points: 0, close: [] }
  if (chosenAnalyzer === null) return out
  const lines = a.lines.filter((l) => !l.unparseable)
  const exact = new Set<string>()
  for (const line of lines) for (const i of chosenAnalyzer.analyzeLine(line.line)!.coverers) exact.add(chosenAnalyzer.nameOf(i))
  for (const name of chosen) {
    if (exact.has(name)) {
      out.points += 1
      continue
    }
    const like = closeMatch ? lines.find((l) => closeMatch(name, l.parsed.item)) : undefined
    if (!like) continue
    out.points += 0.5
    out.close.push({ chosen: name, ingredient: like.parsed.item })
  }
  return out
}

const FOOD_CODES: ReadonlySet<LeftOutRecipe['code']> = new Set(['tag_excluded', 'include_tags', 'dietary_restriction', 'ingredient_excluded'] as const)

function emptyReason(recipes: number, leftOut: readonly LeftOutRecipe[]): EmptyReason {
  if (recipes === 0) return 'no_recipes'
  const has = (code: LeftOutRecipe['code']) => leftOut.some((l) => l.code === code)
  if (leftOut.length === recipes && leftOut.every((l) => FOOD_CODES.has(l.code) || l.code === 'excluded_id') && leftOut.some((l) => FOOD_CODES.has(l.code))) return 'food_settings'
  if (has('dismissed')) return 'dismissed'
  return has('not_chosen') ? 'not_chosen' : 'none_left'
}
