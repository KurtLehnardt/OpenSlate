/**
 * "Plan it" on an idea (docs/specs/recipe-ideas.md 5.1): the dinner is written by the code of the meal picker
 * (planSlot), after a last look at what is stored now. All of it is one transaction, so nothing can come in between:
 *   - a dinner that was planned meanwhile, on another screen or by sync, or a repeating one that falls on the day, stays;
 *   - the recipe must still be there and must still fit the family's food settings, by the engine that suggested it.
 *     The check fails closed: when it cannot be made, nothing is planned.
 */
import { suggestMeals } from '@skylite/shared'
import type { Repos } from '../db/repos/types'
import type { MealRecord } from '../db/rows'
import { planSlot } from '../meal-picker'
import { occurrencesBySlot, slotKeyOf } from '../meal-repeat'
import { foodSettings, IDEA_SLOT, ideaRecipe } from './suggestions'

export type PlanIdeaResult =
  | { outcome: 'planned'; meal: MealRecord }
  /** The day has a dinner already. */
  | { outcome: 'taken' }
  /** The recipe no longer fits the food settings, or the day is over. */
  | { outcome: 'unsuitable' }
  /** The recipe was deleted. */
  | { outcome: 'gone' }

export function planIdea(repos: Repos, { recipeId, date, today }: { recipeId: string; date: string; today: string }): Promise<PlanIdeaResult> {
  return repos.tx(async (r): Promise<PlanIdeaResult> => {
    const household = await r.households.get()
    if (!household) throw new Error('No household')
    const meals = await r.meals.listRange(household.id, date, date)
    if (meals.some((m) => m.meal_type === IDEA_SLOT)) return { outcome: 'taken' }
    const series = await r.mealSeries.listRange(household.id, date, date)
    if (occurrencesBySlot(series, date, date).has(slotKeyOf(date, IDEA_SLOT))) return { outcome: 'taken' }
    const recipe = await r.recipes.get(recipeId)
    if (!recipe || recipe.household_id !== household.id) return { outcome: 'gone' }
    // One recipe, nothing kept from before. An error in the engine means no idea.
    const { constraints } = foodSettings(household.settings)
    const { ideas } = suggestMeals({ recipes: [ideaRecipe(recipe)], pantry: [], today, date, slot: IDEA_SLOT, constraints })
    if (ideas.length !== 1) return { outcome: 'unsuitable' }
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
