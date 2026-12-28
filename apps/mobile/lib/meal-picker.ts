/**
 * Pure logic for the "plan a meal" picker on the Meals tab
 * (app/(tabs)/meals/index.tsx). One tap on a recipe plans the meal for the
 * picked date and slot, then closes the picker. Re-planning a slot replaces
 * its meal (repos.meals.upsertSlot), so there is nothing to clear first.
 */
import type { MealType } from '@skylite/shared'
import type { Repos } from './db/repos/types'
import type { MealRecord } from './db/rows'

export interface PickerSlot {
  date: string
  mealType: MealType
}

export interface PlanMealInput extends PickerSlot {
  title: string
  recipeId?: string
}

/**
 * Writes one planned meal: upsert into the (household, date, meal_type) slot, so
 * re-planning a slot replaces its meal and keeps the row id. The picker and
 * "Plan it" on a suggestion (lib/recipe-ideas/plan-idea.ts) both write here.
 */
export function planSlot(repos: Pick<Repos, 'meals'>, householdId: string, { date, mealType, title, recipeId }: PlanMealInput): Promise<MealRecord> {
  return repos.meals.upsertSlot({ household_id: householdId, date, meal_type: mealType, title, recipe_id: recipeId ?? null })
}

/** The usePlanMeal input for a tapped recipe. */
export function recipePlanInput(slot: PickerSlot, recipe: { id: string; title: string }): PlanMealInput {
  return { date: slot.date, mealType: slot.mealType, title: recipe.title, recipeId: recipe.id }
}

/** The usePlanMeal input for a typed meal name; null when the name is blank. */
export function customPlanInput(slot: PickerSlot, rawTitle: string): PlanMealInput | null {
  const title = rawTitle.trim()
  if (!title) return null
  return { date: slot.date, mealType: slot.mealType, title }
}

export type PickerOutcome = 'planned' | 'busy' | 'failed'

/**
 * Plan, then close. `busy` guards double taps while the save is in flight
 * (a second tap must not plan twice). The picker closes only after a
 * successful save; on failure it stays open and the caller shows the error.
 */
export async function planAndClose(
  guard: { current: boolean },
  plan: () => Promise<unknown>,
  close: () => void,
): Promise<PickerOutcome> {
  if (guard.current) return 'busy'
  guard.current = true
  try {
    await plan()
  } catch {
    return 'failed'
  } finally {
    guard.current = false
  }
  close()
  return 'planned'
}
