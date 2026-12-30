/**
 * What is written about leftovers (docs/specs/recipe-ideas.md 3.3): "Save leftovers", "Plan it", "Used up" and its Undo.
 * Each is one transaction, so what it looked at is what it changes.
 */
import type { Repos } from '../db/repos/types'
import type { PantryItemRecord } from '../db/rows'
import { planSlot } from '../meal-picker'
import { restoreInput } from '../pantry-view'
import { isLeftover, leftoverInput, leftoverName } from './leftovers'
import { dinnerTaken, type PlanIdeaResult } from './plan-idea'
import { IDEA_SLOT } from './suggestions'

export function saveLeftovers(repos: Repos, { dish, useBy }: { dish: string; useBy: string }): Promise<PantryItemRecord> {
  return repos.tx(async (r) => {
    const household = await r.households.get()
    if (!household) throw new Error('No household')
    return r.pantry.upsert(leftoverInput(household.id, dish, useBy))
  })
}

/**
 * "Plan it": a typed dinner without a recipe link, so nothing goes on a shopping list and the dish does not count as made
 * again. The leftovers stay in the pantry until "Used up". A dinner that is there stays, and nothing is planned from
 * leftovers that are used up or past their date on that day.
 */
export function planLeftover(repos: Repos, { itemId, date, today }: { itemId: string; date: string; today: string }): Promise<PlanIdeaResult> {
  return repos.tx(async (r): Promise<PlanIdeaResult> => {
    if (date < today) return { outcome: 'over' }
    const household = await r.households.get()
    if (!household) throw new Error('No household')
    if (await dinnerTaken(r, household.id, date)) return { outcome: 'taken' }
    const item = await r.pantry.get(itemId)
    if (!item || item.household_id !== household.id || !isLeftover(item)) return { outcome: 'used_up' }
    if (item.expires_on === null || item.expires_on < date) return { outcome: 'past_date' }
    const meal = await planSlot(r, household.id, { date, mealType: IDEA_SLOT, title: leftoverName(item.name) })
    return { outcome: 'planned', meal }
  })
}

/** "Used up": takes the item out of the pantry and returns it for Undo, or null when it is gone already. */
export function markUsedUp(repos: Repos, itemId: string): Promise<PantryItemRecord | null> {
  return repos.tx(async (r) => {
    const item = await r.pantry.get(itemId)
    if (!item || !isLeftover(item)) return null
    return (await r.pantry.remove(item.id)) ? item : null
  })
}

/** Undo of "Used up". The same dish saved anew meanwhile stays as it is. */
export function putBackLeftover(repos: Repos, item: PantryItemRecord): Promise<void> {
  return repos.tx(async (r) => {
    const items = await r.pantry.list(item.household_id)
    if (items.some((i) => i.name_key === item.name_key)) return
    await r.pantry.upsert(restoreInput(item))
  })
}
