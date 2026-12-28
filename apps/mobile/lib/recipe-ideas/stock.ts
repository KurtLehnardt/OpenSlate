/**
 * What the family has at home, as the recipe ideas read it (docs/specs/recipe-ideas.md, section 3.1).
 * The one place between the pantry rows and `suggestMeals`, so that every idea counts the same stock.
 * Expired items stay in: `suggestMeals` knows the day of the meal and ignores what is no longer good then.
 */
import type { PlannerPantryItem } from '@skylite/shared'
import type { PantryItemRecord } from '../db/rows'
import { effectiveStaples } from '../meal-plan/settings'

export interface IdeaStock {
  /** Every pantry item, the staples too. */
  pantry: PlannerPantryItem[]
  /** Always on hand: the names in the meal settings, then the pantry items marked as staples, each once. */
  staples: string[]
}

/** `settingsStaples` is `resolveMealPlanSettings(household.settings).staples`. */
export function ideaStock(
  items: readonly Pick<PantryItemRecord, 'name' | 'expires_on' | 'is_staple'>[],
  settingsStaples: readonly string[]
): IdeaStock {
  return {
    pantry: items.map((p) => ({ name: p.name, expiresOn: p.expires_on })),
    staples: effectiveStaples(settingsStaples, items.filter((p) => p.is_staple).map((p) => p.name)),
  }
}
