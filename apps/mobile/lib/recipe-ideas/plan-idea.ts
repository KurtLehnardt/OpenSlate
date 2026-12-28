/**
 * "Plan it" on an idea (docs/specs/recipe-ideas.md 5.1): the dinner is written by the code of the meal picker
 * (planSlot), after a last look at what is stored now. All of it is one transaction, so nothing can come in between:
 *   - a dinner that was planned meanwhile, on another screen or by sync, or a repeating one that falls on the day, stays;
 *   - the recipe must still be there and must still fit the family's food settings, by the engine that suggested it.
 *     The check fails closed: when it cannot be made, nothing is planned and the caller gets the error.
 */
import { suggestMeals } from '@skylite/shared'
import type { Repos } from '../db/repos/types'
import type { MealRecord } from '../db/rows'
import { planSlot } from '../meal-picker'
import { occurrencesBySlot, slotKeyOf } from '../meal-repeat'
import { foodSettings, IDEA_SLOT } from './food-settings'
import { ideaRecipe } from './suggestions'

export type PlanIdeaResult =
  | { outcome: 'planned'; meal: MealRecord }
  /** The day has a dinner already. */
  | { outcome: 'taken' }
  /** The day is over: midnight passed under the idea. */
  | { outcome: 'over' }
  /** The recipe no longer fits the food settings. */
  | { outcome: 'unsuitable' }
  /** The recipe is for another meal now, such as a dessert. */
  | { outcome: 'other_meal' }
  /** The recipe was deleted. */
  | { outcome: 'gone' }

export function planIdea(repos: Repos, { recipeId, date, today }: { recipeId: string; date: string; today: string }): Promise<PlanIdeaResult> {
  return repos.tx(async (r): Promise<PlanIdeaResult> => {
    if (date < today) return { outcome: 'over' }
    const household = await r.households.get()
    if (!household) throw new Error('No household')
    const meals = await r.meals.listRange(household.id, date, date)
    if (meals.some((m) => m.meal_type === IDEA_SLOT)) return { outcome: 'taken' }
    const series = await r.mealSeries.listRange(household.id, date, date)
    if (occurrencesBySlot(series, date, date).has(slotKeyOf(date, IDEA_SLOT))) return { outcome: 'taken' }
    const recipe = await r.recipes.get(recipeId)
    if (!recipe || recipe.household_id !== household.id) return { outcome: 'gone' }
    // One recipe, nothing kept from before.
    const { constraints } = foodSettings(household.settings)
    const { ideas, leftOut, error } = suggestMeals({ recipes: [ideaRecipe(recipe)], pantry: [], today, date, slot: IDEA_SLOT, constraints })
    if (ideas.length !== 1) {
      const code = leftOut[0]?.code
      if (code === undefined) throw new Error(`The recipe could not be checked: ${error ?? 'no result'}`)
      return { outcome: code === 'slot_fit' ? 'other_meal' : 'unsuitable' }
    }
    const meal = await planSlot(r, household.id, { date, mealType: IDEA_SLOT, title: recipe.title, recipeId: recipe.id })
    return { outcome: 'planned', meal }
  })
}

/** Undo: takes the dinner away, unless somebody changed or replaced it since. False when it stays, or is gone already. */
export function undoPlanIdea(repos: Repos, planned: MealRecord): Promise<boolean> {
  return repos.tx(async (r) => {
    const now = await r.meals.get(planned.id)
    const same = now !== null && JSON.stringify([now.date, now.meal_type, now.title, now.recipe_id, now.extra_dishes, now.member_ids]) ===
      JSON.stringify([planned.date, planned.meal_type, planned.title, planned.recipe_id, planned.extra_dishes, planned.member_ids])
    return same ? r.meals.remove(planned.id) : false
  })
}
