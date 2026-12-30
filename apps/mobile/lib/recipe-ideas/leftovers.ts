/**
 * Leftovers (docs/specs/recipe-ideas.md 3.3): what is left of a meal, kept as a pantry item in the category `Leftovers`
 * with a use-by date. They are food to eat again, never an ingredient: everything that reads the pantry for ingredients
 * takes them out with `withoutLeftovers` (most of it through `ideaStock`, stock.ts).
 *
 * Pure: no React, no database, no clock. What the food settings say of them is in leftover-food.ts, what is written in
 * leftover-actions.ts.
 */
import { MAX_PANTRY_NAME } from '../db/repos/pantry'
import type { PantryUpsertInput } from '../db/repos/types'
import type { PantryItemRecord } from '../db/rows'
import { addDaysToKey } from '../meal-week'

export const LEFTOVERS_CATEGORY = 'Leftovers'

/** The use-by date that is filled in: this many days after the meal, the careful end of the range of the advice. */
export const LEFTOVERS_KEEP_DAYS = 3

/**
 * The only text in the app about how long food keeps. It is written by a person from the source in
 * docs/specs/recipe-ideas.md (section 18, S1); change both together.
 */
export const LEFTOVERS_ADVICE = 'FDA advice: use leftovers from the refrigerator within 3 to 4 days.'

/** By the category alone: a person who files something there in the Pantry means the same. */
export const isLeftover = (item: Pick<PantryItemRecord, 'category'>): boolean =>
  (item.category ?? '').trim().toLowerCase() === LEFTOVERS_CATEGORY.toLowerCase()

/** The pantry without leftovers: what may count as an ingredient. */
export const withoutLeftovers = <T extends Pick<PantryItemRecord, 'category'>>(items: readonly T[]): T[] =>
  items.filter((item) => !isLeftover(item))

const SUFFIX = ' (leftovers)'
const SUFFIX_AT_END = /\s*\(leftovers\)\s*$/i
// Also what a person types after the name: "Beef stew leftovers".
const SAID_AT_END = /(\s*\(leftovers\)|\s+leftovers)+$/i

/** Whether a meal or an item is named as leftovers are. */
export const isLeftoverTitle = (title: string): boolean => SUFFIX_AT_END.test(title)

const squash = (text: string): string => text.trim().replace(/\s+/g, ' ')

/** "Beef stew (leftovers)" -> "Beef stew". A name that is only the suffix stays. */
export function dishOf(name: string): string {
  const all = squash(name)
  return all.replace(SAID_AT_END, '') || all
}

/** The name of the pantry item and of the planned meal: "Beef stew (leftovers)", cut to what a pantry name can hold. */
export const leftoverName = (dish: string): string => `${dishOf(dish).slice(0, MAX_PANTRY_NAME - SUFFIX.length).trimEnd()}${SUFFIX}`

/** Two titles that differ only in case and spaces name the same dish. */
export const titleKey = (title: string): string => squash(title).toLowerCase()

export const useByFrom = (mealDate: string): string => addDaysToKey(mealDate, LEFTOVERS_KEEP_DAYS)

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const dayOf = (key: string): Date => new Date(`${key}T00:00:00Z`)

/** "Saturday, October 17". */
export function longDate(key: string): string {
  const day = dayOf(key)
  return `${WEEKDAYS[day.getUTCDay()]}, ${MONTHS[day.getUTCMonth()]} ${day.getUTCDate()}`
}

/** "Use by today.", "Use by tomorrow.", "Use by Saturday." within a week, else "Use by October 30.". */
export function useByText(useBy: string, today: string): string {
  const days = Math.round((dayOf(useBy).getTime() - dayOf(today).getTime()) / 86_400_000)
  if (days === 0) return 'Use by today.'
  if (days === 1) return 'Use by tomorrow.'
  const day = dayOf(useBy)
  if (days > 1 && days < 7) return `Use by ${WEEKDAYS[day.getUTCDay()]}.`
  return `Use by ${MONTHS[day.getUTCMonth()]} ${day.getUTCDate()}.`
}

/** What "Save leftovers" says when it is done. */
export const savedText = (dish: string, useBy: string, today: string): string => `${dish} saved. ${useByText(useBy, today)}`

/**
 * The leftovers that may be suggested for a meal on `date`, the first to go first. Not offered: past the date on that
 * day, without a date (nobody knows how old they are), or already planned under their name (`planned`, by `titleKey`).
 */
export function offeredLeftovers<T extends Pick<PantryItemRecord, 'id' | 'name' | 'category' | 'expires_on'>>(
  items: readonly T[],
  date: string,
  planned: ReadonlySet<string> = new Set()
): T[] {
  return items
    .filter((i) => isLeftover(i) && i.expires_on !== null && i.expires_on >= date && !planned.has(titleKey(leftoverName(i.name))))
    .sort((a, b) => a.expires_on!.localeCompare(b.expires_on!) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

/**
 * The date "Save leftovers" starts with. One name is one item: where it still holds an older portion that is good for
 * less long, that date holds for both.
 */
export function keptUseBy(existing: Pick<PantryItemRecord, 'expires_on'> | null | undefined, filled: string, today: string): string {
  const before = existing?.expires_on
  return before && before >= today && before < filled ? before : filled
}

/**
 * What "Save leftovers" writes. Mode `set`: saving the same dish again states its new date, where an add would keep the
 * older one. Amount and staple are not stated, so what an item of that name has stays.
 */
export function leftoverInput(householdId: string, dish: string, useBy: string): PantryUpsertInput {
  return {
    household_id: householdId,
    name: leftoverName(dish),
    category: LEFTOVERS_CATEGORY,
    expires_on: useBy,
    mode: 'set',
  }
}
