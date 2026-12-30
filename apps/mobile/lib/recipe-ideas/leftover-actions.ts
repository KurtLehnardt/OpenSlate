/**
 * What is written about leftovers (docs/specs/recipe-ideas.md 3.3): "Save leftovers", "Plan it", "Used up" and its Undo.
 * Each is one transaction, so what it looked at is what it changes.
 */
import type { Repos } from '../db/repos/types'
import type { PantryItemRecord } from '../db/rows'
import { planSlot } from '../meal-picker'
import { findByName, restoreInput } from '../pantry-view'
import { isLeftover, keptUseBy, leftoverInput, leftoverName } from './leftovers'
import { dinnerTaken, type PlanIdeaResult } from './plan-idea'
import { IDEA_SLOT } from './suggestions'

/** What the form of "Save leftovers" hands over. */
export interface LeftoverChoice {
  dish: string
  useBy: string
  /** A person set the date in the form: it is used as it is. */
  byHand: boolean
  /** The form said that an item of the family has this name, and the person chose to replace it. */
  replace: boolean
}

export interface SavedLeftovers {
  item: PantryItemRecord
  /** The item of that name as it was before; null when there was none. */
  before: PantryItemRecord | null
}

/**
 * "Save leftovers". An item of the same name is written over: its date is stated anew, unless it is still good for less
 * long and nobody set a date by hand. One that is not in Leftovers is the family's own, and is taken over only when
 * `replace` says so.
 */
export function saveLeftovers(repos: Repos, { dish, useBy, byHand, replace, today }: LeftoverChoice & { today: string }): Promise<SavedLeftovers> {
  return repos.tx(async (r) => {
    const household = await r.households.get()
    if (!household) throw new Error('No household')
    const before = findByName(await r.pantry.list(household.id), leftoverName(dish)) ?? null
    if (before && !isLeftover(before) && !replace) throw new Error('An item of the pantry has this name')
    const item = await r.pantry.upsert(leftoverInput(household.id, dish, byHand ? useBy : keptUseBy(before, useBy, today)))
    return { item, before }
  })
}

/** Undo of "Save leftovers". False, and nothing is written, when the item was changed or removed since. */
export function undoSaveLeftovers(repos: Repos, { item, before }: SavedLeftovers): Promise<boolean> {
  return repos.tx(async (r) => {
    const now = await r.pantry.get(item.id)
    if (!now || now.category !== item.category || now.expires_on !== item.expires_on) return false
    if (!before) return r.pantry.remove(item.id)
    await r.pantry.update(item.id, { category: before.category, expires_on: before.expires_on })
    return true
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
