/**
 * The last look at a recipe before it is planned (docs/specs/recipe-ideas.md 4.2 and 5.1): do the family's food settings
 * and the meal allow it? "Plan it" on an idea, Swap and the Apply of Plan my week all ask here, by the engine that
 * suggested the dish, so there is one rule. Pure.
 */
import { isDietaryRestriction, normalizeTag, suggestMeals, type FoodConstraints, type PlannerRecipe, type PlanSlot, type SuggestCache } from '@skylite/shared'
import { resolveMealPlanSettings } from '../meal-plan/settings'
import { getMealPreferences } from '../meal-prefs'

/**
 * The diets as they are stored, for the engine. `getMealPreferences` drops a diet it does not know; here it stays in,
 * because the engine then says that nothing is enforced for it, and a person has to hear that.
 */
export function dietsToEnforce(settings: unknown): readonly string[] {
  const known = getMealPreferences(settings).dietaryRestrictions
  const object = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
  const root = object(settings)
  const raw = object(root.meal_preferences).dietary_restrictions ?? root.meal_dietary_restrictions
  if (raw === undefined || raw === null) return known
  const list = typeof raw === 'string' ? [raw] : raw
  // Not a list at all: handed on as it is, so that the engine warns.
  if (!Array.isArray(list)) return known.length > 0 ? known : (raw as never)
  return [...known, ...list.filter((r) => !isDietaryRestriction(normalizeTag(r))).map(String)]
}

/** What decides which recipes the family may eat, from `households.settings`. */
export function storedFoodRules(settings: unknown) {
  const plan = resolveMealPlanSettings(settings)
  return {
    includeTags: plan.diet,
    excludeTags: plan.excludeTags,
    excludeIngredients: plan.excludeIngredients,
    dietaryRestrictions: dietsToEnforce(settings) as string[],
  }
}

/** Whether the family leaves anything out. Something that is no list counts: a person has to look at it. */
export const hasFoodRules = (rules: FoodConstraints): boolean =>
  [rules.includeTags, rules.excludeTags, rules.excludeIngredients, rules.dietaryRestrictions].some((r) => r != null && !(Array.isArray(r) && r.length === 0))

/** What the engine did not understand in the stored diets, one sentence each. It enforces nothing for these, so somebody must be told. */
export function dietProblems(dietaryRestrictions: FoodConstraints['dietaryRestrictions'] | undefined): string[] {
  // The engine does not throw: its error is in the result, without warnings.
  const { warnings, error } = suggestMeals({ recipes: [], pantry: [], today: '2000-01-01', slot: 'dinner', constraints: { dietaryRestrictions } })
  return error === undefined ? warnings.map((w) => w.message) : ['The diets could not be read.']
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
