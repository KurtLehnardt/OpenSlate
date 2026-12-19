import { planMeals } from './planner'
import type { PlannerRecipe } from './types'

/**
 * Why a recipe breaks the household's restrictions, or null when it does not.
 * For a screen that adds a recipe by hand (the planner only filters what it
 * picks itself). Runs the planner's own constraints on this one recipe, so the
 * answer is the same one "Left out" would give: "Not vegetarian", 'Possibly
 * contains dairy ("2 tbsp butter")', "Missing the required tag "halal"".
 * `excludeIngredients` (the household's "leave out" list) is checked too.
 * Same convenience filter, same limits: check labels.
 */
export function dietaryProblem(
  recipe: PlannerRecipe,
  restrictions: readonly string[],
  excludeIngredients: readonly string[] = []
): string | null {
  if (restrictions.length === 0 && excludeIngredients.length === 0) return null
  const plan = planMeals({
    recipes: [recipe],
    pantry: [],
    startDate: '2000-01-03',
    endDate: '2000-01-03',
    slots: ['dinner'],
    householdSize: 1,
    seed: 0,
    constraints: { dietaryRestrictions: restrictions, excludeIngredients },
  })
  return plan.excluded.find((e) => e.recipeId === recipe.id)?.reason ?? null
}
