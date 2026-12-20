/**
 * List types (schema v3, lists.list_type): shopping, to-do and other.
 *
 * Every type keeps the same checklist behaviour. The type only decides where a
 * list is offered: anything that sends items to a store or a groceries flow
 * (recipe "Add ingredients to list", a default Groceries list, the Cart and
 * Kroger work) must only target shopping lists. Use isShoppingList /
 * shoppingListsOnly for that, never a name match such as "Groceries".
 */
import type { ListType } from './db/rows'

export type { ListType }

/** Every list type, in the order the chips show them. Must match the v3 CHECK. */
export const LIST_TYPES: readonly ListType[] = ['shopping', 'todo', 'other']

/** The type of a new list when none is chosen, and of every list made before v3. */
export const DEFAULT_LIST_TYPE: ListType = 'shopping'

/** Name of the shopping list created when a groceries flow finds none. */
export const GROCERIES_LIST_NAME = 'Groceries'

export const LIST_TYPE_LABELS: Readonly<Record<ListType, string>> = {
  shopping: 'Shopping',
  todo: 'To-do',
  other: 'Other',
}

/** MaterialCommunityIcons glyph names shown on list cards. */
export const LIST_TYPE_ICONS: Readonly<Record<ListType, 'cart-outline' | 'checkbox-marked-outline' | 'format-list-bulleted'>> = {
  shopping: 'cart-outline',
  todo: 'checkbox-marked-outline',
  other: 'format-list-bulleted',
}

export function isListType(v: unknown): v is ListType {
  return typeof v === 'string' && (LIST_TYPES as readonly string[]).includes(v)
}

/**
 * The stored type of a list, falling back to shopping for a row without one
 * (a cached pre-v3 object). An unknown value is not a shopping list.
 */
export function listTypeOf(list: { list_type?: string | null }): ListType | null {
  if (list.list_type == null) return DEFAULT_LIST_TYPE
  return isListType(list.list_type) ? list.list_type : null
}

/** True only for shopping lists: the only lists a store or groceries flow may target. */
export function isShoppingList(list: { list_type?: string | null }): boolean {
  return listTypeOf(list) === 'shopping'
}

/** The shopping lists of `lists`, in their original order. Use for every store or groceries picker. */
export function shoppingListsOnly<T extends { list_type?: string | null }>(lists: readonly T[]): T[] {
  return lists.filter(isShoppingList)
}

/**
 * The list a groceries flow (recipe "Add ingredients to list") adds to: the
 * default shopping list, else the first shopping list, else null (the caller
 * then offers to create a Groceries shopping list). Never a to-do or other list.
 */
export function groceriesTarget<T extends { list_type?: string | null; is_default?: boolean | null }>(
  lists: readonly T[] | null | undefined
): T | null {
  const shopping = shoppingListsOnly(lists ?? [])
  return shopping.find((l) => l.is_default) ?? shopping[0] ?? null
}

/** Filter chips on the Lists screen: 'all' or one list type. */
export type ListTypeFilter = 'all' | ListType

export const LIST_TYPE_FILTER_LABELS: Readonly<Record<ListTypeFilter, string>> = {
  all: 'All',
  ...LIST_TYPE_LABELS,
}

export const LIST_TYPE_FILTERS: readonly ListTypeFilter[] = ['all', ...LIST_TYPES]

/** `lists` narrowed to the chosen filter ('all' keeps every list). Order is kept. */
export function filterListsByType<T extends { list_type?: string | null }>(
  lists: readonly T[],
  filter: ListTypeFilter
): T[] {
  if (filter === 'all') return [...lists]
  return lists.filter((l) => listTypeOf(l) === filter)
}

/** The ListType for a chip label ('To-do' -> 'todo'), or null. */
export function listTypeFromLabel(label: string | undefined): ListType | null {
  if (label === undefined) return null
  return LIST_TYPES.find((t) => LIST_TYPE_LABELS[t] === label) ?? null
}

/** The filter for a chip label ('All' -> 'all'), or null. */
export function listTypeFilterFromLabel(label: string | undefined): ListTypeFilter | null {
  if (label === undefined) return null
  return LIST_TYPE_FILTERS.find((f) => LIST_TYPE_FILTER_LABELS[f] === label) ?? null
}

/**
 * The filter to use after the lists changed, given the list the detail pane
 * was showing (with its type at that time). When that list's type changed and
 * the current filter would now hide it, returns 'all' so the pane keeps
 * showing it instead of jumping to another list; otherwise `filter`.
 */
export function filterAfterTypeChange<T extends { id: string; list_type?: string | null }>(
  lists: readonly T[],
  filter: ListTypeFilter,
  shown: { id: string; list_type?: string | null } | null
): ListTypeFilter {
  if (filter === 'all' || !shown) return filter
  const now = lists.find((l) => l.id === shown.id)
  if (!now) return filter // deleted: selectionAfterDelete handles it
  const type = listTypeOf(now)
  if (type === listTypeOf(shown) || type === filter) return filter
  return 'all'
}
