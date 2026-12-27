/**
 * What the grocery tile counts (docs/specs/today-screen.md 3.3, 12): the shopping list that groceries go to, by the
 * rule of the meal planner and "Add to list". Pure.
 */
import { resolveTargetListId } from '../meal-plan/review'
import { resolveMealPlanSettings } from '../meal-plan/settings'

interface CountedList {
  id: string
  name: string
  list_type?: string | null
  is_default?: boolean | null
  items: readonly { checked?: boolean | null }[]
}

/** The list, its name and how many of its items are open, or null when the household has no shopping list. */
export function groceryList(lists: readonly CountedList[], householdSettings: unknown): { id: string; name: string; open: number } | null {
  const id = resolveTargetListId(resolveMealPlanSettings(householdSettings).listId, lists)
  const list = lists.find((l) => l.id === id)
  return list ? { id: list.id, name: list.name, open: list.items.filter((i) => !i.checked).length } : null
}

export const groceryWords = (open: number): string => (open === 0 ? 'Nothing to buy' : `${open} to buy`)
