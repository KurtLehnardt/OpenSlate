/**
 * The last look at a recipe before it is planned (docs/specs/recipe-ideas.md 4.2 and 5.1): do the family's food settings
 * and the meal allow it? "Plan it" on an idea, Swap and the Apply of Plan my week all ask here, by the engine that
 * suggested the dish, so there is one rule. Pure.
 */
import { checkGeneratedRecipe, isDietaryRestriction, normalizeTag, suggestMeals, type FoodConstraints, type PlannerRecipe, type PlanSlot, type SuggestCache } from '@skylite/shared'
import { normalizeName, resolveMealPlanSettings } from '../meal-plan/settings'
import { getMealPreferences } from '../meal-prefs'

type Fields = Record<string, unknown>
const isObject = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v)
const isAbsent = (v: unknown): v is null | undefined => v === null || v === undefined
/** The two objects the food settings are kept in, and the older list of the web app. */
const parts = (settings: unknown) => {
  const root: Fields = isObject(settings) ? settings : {}
  return { plan: root.meal_plan, preferences: root.meal_preferences, olderDiets: root.meal_dietary_restrictions }
}
const field = (part: unknown, key: string): unknown => (isObject(part) ? part[key] : undefined)

/** Something stored that is no text, as a text, so that a warning can name it. */
const asText = (v: unknown): string => (typeof v === 'string' ? v : (JSON.stringify(v) ?? String(v)))

/** What the app makes of a stored list, and after it the entries that it passed over. */
function withPassedOver(known: readonly string[], stored: readonly unknown[], spell: (v: unknown) => string): string[] {
  const out = new Map(known.map((name) => [spell(name), name]))
  for (const name of stored.map(asText)) if (name.trim() !== '' && !out.has(spell(name))) out.set(spell(name), name)
  return [...out.values()]
}

/**
 * The stored lists of diets that count. `getMealPreferences` chooses in the same way: the app's own list, and the older
 * one of the web app while the own one is missing or names no diet. An empty own list is an answer: every diet was taken away.
 */
function dietLists(settings: unknown): unknown[] {
  const { preferences, olderDiets } = parts(settings)
  // A bare value in the place of the preferences can still name a diet.
  const own = isObject(preferences) ? preferences.dietary_restrictions : preferences
  const answers = Array.isArray(own) && (own.length === 0 || own.some((d) => isDietaryRestriction(normalizeTag(d))))
  return (answers ? [own] : [own, olderDiets]).filter((list) => !isAbsent(list))
}

/**
 * The diets as they are stored, for the engine. `getMealPreferences` drops a diet it does not know; here it stays in,
 * because the engine then says that nothing is enforced for it, and a person has to hear that.
 */
export function dietsToEnforce(settings: unknown): readonly string[] {
  const known = getMealPreferences(settings).dietaryRestrictions
  const lists = dietLists(settings)
  // Not a list at all: handed on as it is, so that the engine warns.
  if (known.length === 0 && lists.length === 1 && isObject(lists[0])) return lists[0] as never
  return withPassedOver(known, lists.flat(), normalizeTag)
}

/**
 * What decides which recipes the family may eat, from `households.settings`. The settings screens pass over an entry
 * they cannot read. Here it is handed on, because an allergy that is passed over is an allergy nobody checks: the
 * engine leaves out what it can and says what it does not know (`dietProblems`).
 */
export function storedFoodRules(settings: unknown) {
  const plan = resolveMealPlanSettings(settings)
  const stored = parts(settings).plan
  const list = (v: unknown): unknown[] => (isAbsent(v) ? [] : Array.isArray(v) ? v : [v])
  // A tag that cannot be read is not made a condition: every recipe would lack it.
  const texts = (v: unknown) => list(v).filter((x) => typeof x === 'string')
  return {
    includeTags: withPassedOver(plan.diet, texts(field(stored, 'diet')), normalizeTag),
    excludeTags: withPassedOver(plan.excludeTags, texts(field(stored, 'exclude_tags')), normalizeTag),
    excludeIngredients: withPassedOver(plan.excludeIngredients, list(isObject(stored) ? stored.exclude_ingredients : stored), normalizeName),
    dietaryRestrictions: dietsToEnforce(settings) as string[],
  }
}

/**
 * The stored rules for the check of a generated recipe (`checkGeneratedRecipe`). It throws when a list is damaged: nobody
 * knows then what the family leaves out, and a new recipe from a model is no loss.
 */
export function rulesForCheck(settings: unknown): FoodConstraints {
  const { plan, preferences } = parts(settings)
  const isPart = (v: unknown) => isAbsent(v) || isObject(v)
  const isTexts = (v: unknown) => isAbsent(v) || (Array.isArray(v) && Array.from(v as unknown[]).every((x) => typeof x === 'string'))
  const lists = [...['diet', 'exclude_tags', 'exclude_ingredients'].map((key) => field(plan, key)), ...dietLists(settings)]
  if (![settings, plan, preferences].every(isPart) || !lists.every(isTexts)) throw new Error('The food settings cannot be read')
  return storedFoodRules(settings)
}

/**
 * Which of the chosen foods a new recipe for this family can use, and which its food settings leave out. The check of the
 * finished recipe decides, asked about each food alone: a food that it does not let through would only bring a recipe
 * that is thrown away, and with a provider one that costs money.
 */
export function chosenFoods(chosen: readonly string[], rules: FoodConstraints): { use: string[]; leftOut: string[] } {
  const use: string[] = []
  const leftOut: string[] = []
  for (const name of chosen) {
    const check = checkGeneratedRecipe({ title: 'Dish', description: '', ingredients: [name, name], steps: ['Cook.'] }, rules)
    const against = !check.ok && (check.problem.code === 'left_out' || check.problem.code === 'diet')
    ;(against ? leftOut : use).push(name)
  }
  return { use, leftOut }
}

/** Whether the family leaves anything out. Something that is no list counts: a person has to look at it. */
export const hasFoodRules = (rules: FoodConstraints): boolean =>
  [rules.includeTags, rules.excludeTags, rules.excludeIngredients, rules.dietaryRestrictions].some((r) => r != null && !(Array.isArray(r) && r.length === 0))

/**
 * What the engine did not understand in the diets and in the foods to leave out, one sentence each. It enforces nothing
 * for such a diet and nearly nothing for such a food, so somebody must be told.
 */
export function dietProblems(dietaryRestrictions: FoodConstraints['dietaryRestrictions'] | undefined, excludeIngredients?: FoodConstraints['excludeIngredients']): string[] {
  // The engine does not throw: its error is in the result, without warnings.
  const { warnings, error } = suggestMeals({ recipes: [], pantry: [], today: '2000-01-01', slot: 'dinner', constraints: { dietaryRestrictions, excludeIngredients } })
  return error === undefined ? warnings.map((w) => w.message) : ['The food settings could not be read.']
}

export type Refusal =
  /** The food settings leave the recipe out. */
  | 'unsuitable'
  /** Only the meal is wrong: the recipe is for another one, such as a dessert. */
  | 'other_meal'
  /** The check could not be made, so nobody knows. */
  | 'unchecked'

/**
 * Why the recipe may not be planned for the meal, or null when it may. The no-repeat window plays no part. It fails
 * closed: an error is a refusal, and `error` says which one. For an unsuitable recipe `reason` says why, fit to show.
 */
export function checkRecipe(
  recipe: PlannerRecipe,
  slot: PlanSlot,
  day: string,
  rules: FoodConstraints,
  cache?: SuggestCache
): { refused: Refusal | null; error?: string; reason?: string } {
  try {
    const { ideas, leftOut, error } = suggestMeals({ recipes: [recipe], pantry: [], today: day, slot, constraints: { ...rules, noRepeatDays: 0 } }, cache)
    if (ideas.length === 1) return { refused: null }
    const code = leftOut[0]?.code
    if (code === undefined) return { refused: 'unchecked', error: error ?? 'no result' }
    return code === 'slot_fit' ? { refused: 'other_meal' } : { refused: 'unsuitable', reason: leftOut[0].reason }
  } catch (error) {
    return { refused: 'unchecked', error: String(error) }
  }
}
