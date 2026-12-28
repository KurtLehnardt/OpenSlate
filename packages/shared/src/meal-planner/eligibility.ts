import { exclusionTermSteps, NON_MEAL_TAGS, normalizeTag, type AnalyzedRecipe, type Analyzer, type ExclusionTerm } from './analyze'
import { breaksVegDiet, dietaryRules, dietBreaker, type DietaryRules } from './dietary'
import { readFoodEntry, unknownFoodText, type FoodTerm } from './food-entries'
import { finish, type Steps } from './steps'
import { PLAN_SLOTS, type ExcludedRecipe, type PlannerConstraints, type PlanWarning, type PlannerRecipe, type PlanSlot } from './types'

/**
 * The rules that remove a recipe: ids the family never wants, diets, excluded tags and
 * ingredients to leave out. The planner (`planMeals`) and the suggestions (`suggestMeals`)
 * both ask this file, so there is one allergen rule in the app and not two. Nothing here is
 * ever relaxed. A convenience filter, not an allergy guarantee.
 */

/** Weeks have the same weekday 7 days apart, so 7 allows Tuesday's dinner next Tuesday. */
export const DEFAULT_NO_REPEAT_DAYS = 7

/** The household's no-repeat window in whole days, 0 for none. Anything that is not a number is the default. */
export function resolveNoRepeatDays(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : DEFAULT_NO_REPEAT_DAYS
}

/** The part of the planner's constraints that says which recipes the family may eat. */
export type FoodConstraints = Pick<PlannerConstraints, 'includeTags' | 'excludeTags' | 'dietaryRestrictions' | 'excludeIngredients' | 'excludeRecipeIds'>

/** The constraints, read and normalised, before the slow part (`compileFoodRules`). */
interface RuleLists {
  diet: DietaryRules
  includeTags: string[]
  excludeTags: Set<string>
  excludeIds: Set<string>
  /** Foods to leave out that no list knows. Only a recipe that names them exactly is left out, so somebody must be told. */
  unknownFoods: string[]
  terms: FoodTerm[]
}

/** The constraints, ready to test recipes with. */
export interface FoodRules extends Omit<RuleLists, 'terms'> {
  excludeTerms: ExclusionTerm[]
}

/** Dietary restrictions are hard filters merged into the tag and ingredient constraints; vegetarian and vegan scan the text. */
function ruleLists(constraints: FoodConstraints): RuleLists {
  const diet = dietaryRules(constraints.dietaryRestrictions)
  // "peanut" that arrived as bare text is a list of one, not of six letters.
  const given = typeof constraints.excludeIngredients === 'string' ? [constraints.excludeIngredients] : (constraints.excludeIngredients ?? [])
  const entries = given.filter((t): t is string => typeof t === 'string').map(readFoodEntry)
  return {
    diet,
    includeTags: [...new Set([...(constraints.includeTags ?? []).map(normalizeTag).filter(Boolean), ...diet.includeTags])],
    excludeTags: new Set((constraints.excludeTags ?? []).map(normalizeTag).filter(Boolean)),
    excludeIds: new Set(constraints.excludeRecipeIds ?? []),
    unknownFoods: [...new Set(entries.flatMap((e) => e.unknown))],
    terms: [...entries.flatMap((e) => e.terms), ...diet.excludeTerms.map((name) => ({ name, shown: name }))],
  }
}

/** An allergen group has up to 200 names to prepare, so this stops between them. */
function* compileFoodRules({ terms, ...lists }: RuleLists): Steps<FoodRules> {
  const excludeTerms: ExclusionTerm[] = []
  for (const { name, shown } of terms) {
    const compiled = yield* exclusionTermSteps(name, shown)
    if (compiled !== null) excludeTerms.push(compiled)
  }
  return { ...lists, excludeTerms }
}

export function foodRules(constraints: FoodConstraints): FoodRules {
  return finish(compileFoodRules(ruleLists(constraints)))
}

/** What was not understood in the household's diets. Nothing is enforced for it, so somebody must be told. */
function dietWarnings(given: unknown, diet: DietaryRules): PlanWarning[] {
  const messages = diet.unknown.map((name) => `Unknown dietary restriction "${name}" ignored.`)
  if (diet.notAList) messages.unshift('constraints.dietaryRestrictions is not a list.' + (typeof given === 'string' ? ' It was read as one restriction.' : ' It was ignored.'))
  return messages.map((message) => ({ code: 'invalid_input', message }))
}

/** What was not understood in the household's food settings: diets first, then foods to leave out. */
export function settingsWarnings(constraints: FoodConstraints, rules: Pick<FoodRules, 'diet' | 'unknownFoods'>): PlanWarning[] {
  const foods = rules.unknownFoods.map((name): PlanWarning => ({ code: 'invalid_input', message: unknownFoodText(name) }))
  return [...dietWarnings(constraints.dietaryRestrictions, rules.diet), ...foods]
}

/** The ingredient lines of a recipe that are text, and what was found in entries that could not be read. */
export function recipeLines(recipe: PlannerRecipe): string[] {
  const lines = Array.isArray(recipe.ingredients) ? recipe.ingredients.filter((l): l is string => typeof l === 'string') : []
  return recipe.unreadText ? [...lines, ...recipe.unreadText] : lines
}

type Problem = Pick<ExcludedRecipe, 'code' | 'reason'>

/** Why the family's food settings remove a recipe, or null. Tags first, then diets, then ingredients to leave out. */
function foodProblem(recipe: PlannerRecipe, a: AnalyzedRecipe, rules: FoodRules, analyzer: Pick<Analyzer, 'findExcluded'>): Problem | null {
  const { diet } = rules
  const badTag = [...a.tags].find((t) => rules.excludeTags.has(t))
  if (badTag !== undefined) return { code: 'tag_excluded', reason: `Has the excluded tag "${badTag}"` }
  const missingTag = rules.includeTags.find((t) => !a.tags.has(t))
  if (missingTag !== undefined) return { code: 'include_tags', reason: `Missing the required tag "${missingTag}"` }
  const title = typeof recipe.title === 'string' ? recipe.title : ''
  const lines = recipeLines(recipe)
  if (diet.scan !== null && breaksVegDiet(diet.scan, title, lines)) return { code: 'dietary_restriction', reason: `Not ${diet.scan}` }
  for (const kind of diet.wordScans) {
    const found = dietBreaker(kind, title, lines)
    if (found !== null) return { code: 'dietary_restriction', reason: `Not ${kind} (has ${found})` }
  }
  const hit = analyzer.findExcluded(a, rules.excludeTerms)
  return hit ? { code: 'ingredient_excluded', reason: `Possibly contains ${hit.term} ("${hit.text}")` } : null
}

/** Why a recipe is left out whatever the day and the meal, or null when the family may eat it. */
export function whyLeftOut(id: string, recipe: PlannerRecipe, a: AnalyzedRecipe, rules: FoodRules, analyzer: Pick<Analyzer, 'findExcluded'>): ExcludedRecipe | null {
  if (rules.excludeIds.has(id)) return { recipeId: id, code: 'excluded_id', reason: 'Excluded by you' }
  const problem = foodProblem(recipe, a, rules, analyzer)
  return problem && { recipeId: id, ...problem }
}

// --- keeping the result ---------------------------------------------------------------------------------------

/** A recipe with the time of its last change, the key its result is kept under. */
export interface VersionedRecipe extends PlannerRecipe {
  updatedAt?: string | null
}

/**
 * Results of the food rules, kept by the caller between calculations: the scan is the slowest
 * part once the lines are parsed. Holds the results for one set of food settings; other
 * settings empty it.
 */
export interface FoodRuleCache {
  settings: string | null
  rules: FoodRules | null
  results: Map<string, { updatedAt: string | null; text: string; problem: Problem | null }>
}

export function createFoodRuleCache(): FoodRuleCache {
  return { settings: null, rules: null, results: new Map() }
}

/** `foodRules` in small pieces, from the cache when the food settings are the ones it was filled with. */
export function* cachedFoodRules(constraints: FoodConstraints, cache: FoodRuleCache): Steps<FoodRules> {
  const lists = ruleLists(constraints)
  const settings = JSON.stringify([lists.diet.restrictions, lists.includeTags, [...lists.excludeTags], lists.terms])
  if (cache.settings === settings && cache.rules !== null) return { ...cache.rules, diet: lists.diet, excludeIds: lists.excludeIds }
  const rules = yield* compileFoodRules(lists)
  cache.settings = settings
  cache.rules = rules
  cache.results = new Map()
  return rules
}

/**
 * `whyLeftOut` with the result kept per recipe id and `updatedAt`. The text the rules read is
 * compared too: a kept "no problem" must never be used for other ingredients, not even when two
 * changes carry the same time. `results` is the map the rules belong to, so that a calculation
 * that was overtaken by one with other settings cannot write into the new results.
 */
export function cachedWhyLeftOut(
  id: string, recipe: VersionedRecipe, a: AnalyzedRecipe, rules: FoodRules, analyzer: Pick<Analyzer, 'findExcluded'>, results: FoodRuleCache['results'],
): ExcludedRecipe | null {
  if (rules.excludeIds.has(id)) return whyLeftOut(id, recipe, a, rules, analyzer)
  const updatedAt = recipe.updatedAt ?? null
  const text = [typeof recipe.title === 'string' ? recipe.title : '', [...a.tags].join('\u0001'), ...recipeLines(recipe)].join('\u0000')
  let kept = results.get(id)
  if (!kept || kept.updatedAt !== updatedAt || kept.text !== text) {
    kept = { updatedAt, text, problem: foodProblem(recipe, a, rules, analyzer) }
    results.set(id, kept)
  }
  return kept.problem && { recipeId: id, ...kept.problem }
}

// --- meals and duplicates -------------------------------------------------------------------------------------

/**
 * Slots a recipe fits. A recipe with meal-slot tags fits exactly those slots.
 * Without one, a recipe tagged only dessert, side or drink fits none (it is not
 * a meal), and any other recipe fits lunch and dinner.
 */
export function fitsSlots(tags: ReadonlySet<string>): Record<PlanSlot, boolean> {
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

/**
 * The recipes by id, and the ids that occur more than once (sorted). Of duplicates the one with
 * the smallest JSON text is kept, so the choice never depends on the order of the input.
 */
export function recipesById<R extends PlannerRecipe>(recipes: readonly R[]): { byId: Map<string, R>; duplicates: string[] } {
  const byId = new Map<string, R>()
  const signatures = new Map<string, string>()
  const signature = (r: R): string => {
    try {
      return JSON.stringify(r)
    } catch {
      return ''
    }
  }
  const dupes = new Set<string>()
  for (const r of Array.isArray(recipes) ? (recipes as readonly R[]) : []) {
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
  return { byId, duplicates: [...dupes].sort() }
}
