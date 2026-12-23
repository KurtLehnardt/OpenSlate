/**
 * One change to a planned meal's dishes from the meal sheet
 * (docs/specs/meal-planner-depth.md 10.2), run through the meals repository
 * (P2), which owns every dish rule. The one rule added here is the sheet's:
 * removing a meal's last dish removes the meal, so it needs the family's
 * confirmation (5.6). The sheet asks from the dishes it shows, which can be a
 * moment out of date; so a removal that was not confirmed reads the meal
 * again and is refused when the dish is now its last one.
 */
import type { MealRecord } from './db/rows'
import type { MealsRepo } from './db/repos/types'
import { dishesOf } from './meal-dishes'

export type MealDishChange =
  | { kind: 'add'; mealId: string; title: string; recipeId?: string | null }
  | { kind: 'rename'; mealId: string; dishId: string; title: string }
  | { kind: 'reorder'; mealId: string; orderedIds: readonly string[] }
  /** `confirmedLast`: the family confirmed removing the meal with its last dish. */
  | { kind: 'remove'; mealId: string; dishId: string; confirmedLast: boolean }

export const LAST_DISH_MESSAGE = "That is now this meal's only dish. Remove it again to remove the meal."

type DishRepo = Pick<MealsRepo, 'get' | 'addDish' | 'renameDish' | 'reorderDishes' | 'removeDish'>

/** Runs the change. Resolves the meal, or null when it was removed with its last dish. Throws a message fit to show. */
export async function runDishChange(meals: DishRepo, change: MealDishChange): Promise<MealRecord | null> {
  switch (change.kind) {
    case 'add':
      return meals.addDish(change.mealId, { title: change.title, recipe_id: change.recipeId ?? null })
    case 'rename':
      return meals.renameDish(change.mealId, change.dishId, change.title)
    case 'reorder':
      return meals.reorderDishes(change.mealId, change.orderedIds)
    case 'remove': {
      if (!change.confirmedLast) {
        const meal = await meals.get(change.mealId)
        if (meal && dishesOf(meal).length <= 1) throw new Error(LAST_DISH_MESSAGE)
      }
      return meals.removeDish(change.mealId, change.dishId)
    }
  }
}
