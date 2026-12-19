/**
 * Does a recipe fit the household's dietary restrictions (issue #173)? For the
 * places that put a recipe in the plan by hand, where the planner is not the one
 * choosing: the meals tab picker and the badge on a meal already in the plan.
 *
 * PURE. It asks the planner's own constraints (dietaryProblem in packages/shared),
 * so the answer matches what Plan my week would leave out. It also reads the
 * household's "leave out" ingredients (settings.meal_plan.exclude_ingredients).
 * A convenience filter, not an allergy guarantee: always check labels.
 */
import { dietaryProblem } from '@skylite/shared'
import type { RecipeRecord } from '../db/rows'
import { toPlannerRecipe } from './apply'
import { resolveMealPlanSettings } from './settings'
import { getMealPreferences } from '../meal-prefs'

/** Why the recipe breaks the household's restrictions, or null when it does not (or nothing is restricted). Never throws. */
export function recipeDietProblem(recipe: Pick<RecipeRecord, 'id' | 'title' | 'ingredients' | 'tags'>, householdSettings: unknown): string | null {
  try {
    const restrictions = getMealPreferences(householdSettings).dietaryRestrictions
    const leaveOut = resolveMealPlanSettings(householdSettings).excludeIngredients
    return dietaryProblem(toPlannerRecipe(recipe), restrictions, leaveOut)
  } catch {
    return null
  }
}

/** The line a confirmation names the problem with. */
export function dietWarningText(title: string, problem: string): string {
  return `${title}: ${problem}. Recipes are checked by their title and ingredients only, so always check labels. Add it anyway?`
}
