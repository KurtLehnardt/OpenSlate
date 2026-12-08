import { dayNumber } from './dates'
import { createAnalyzer, type ParseCache } from './analyze'
import type { ShoppingSource } from './shopping'
import type { DateString, PlannerPantryItem, PlannerRecipe } from './types'

/** One meal to buy for: a recipe, and the date it is eaten (so a pantry item that has expired by then does not count). */
export interface CoverageRequest {
  recipe: PlannerRecipe
  /** `YYYY-MM-DD`. Missing or invalid: no pantry item is treated as expired. */
  date?: DateString | null
}

/**
 * The input of `buildShoppingList` for some recipes against a pantry, computed
 * exactly the way `planMeals` does it for its own shopping list: the same line
 * parsing, the same pantry coverage (`pantryCoversIngredient`, presence only,
 * expired items skipped on the meal's date), optional and unparseable lines
 * left out, and the same scale (`householdSize / servings` when both are known,
 * otherwise 1). Meal planning P5 uses it to build a grocery list for meals that
 * are already planned, without running the planner again.
 *
 * Pass the same `parseCache` between calls to skip parsing repeated lines.
 * Odd input is skipped, not thrown on: a request that is null or has no recipe,
 * a recipe whose ingredients are not an array, a non-string line, and a
 * `requests` or `pantry` that is not an array.
 */
export function shoppingSources(
  requests: readonly CoverageRequest[],
  pantry: readonly PlannerPantryItem[],
  householdSize?: number | null,
  parseCache?: ParseCache,
): ShoppingSource[] {
  const analyzer = createAnalyzer(Array.isArray(pantry) ? pantry : [], parseCache)
  const scaleTo = typeof householdSize === 'number' && Number.isFinite(householdSize) && householdSize > 0 ? householdSize : null
  const sources: ShoppingSource[] = []
  for (const request of Array.isArray(requests) ? requests : []) {
    if (!request || typeof request !== 'object' || !request.recipe) continue
    const { recipe, date } = request
    const a = analyzer.analyzeRecipe(recipe)
    const day = dayNumber(date) ?? Number.NEGATIVE_INFINITY
    const { coverage } = analyzer.coverageAt(a, day)
    sources.push({ coverage, scale: scaleTo !== null && a.servings !== null ? scaleTo / a.servings : 1 })
  }
  return sources
}
