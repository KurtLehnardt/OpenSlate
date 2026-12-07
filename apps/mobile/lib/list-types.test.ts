import { describe, expect, it } from 'vitest'
import {
  DEFAULT_LIST_TYPE,
  LIST_TYPES,
  LIST_TYPE_FILTERS,
  LIST_TYPE_ICONS,
  LIST_TYPE_LABELS,
  filterAfterTypeChange,
  filterListsByType,
  groceriesTarget,
  isListType,
  isShoppingList,
  listTypeFilterFromLabel,
  listTypeFromLabel,
  listTypeOf,
  shoppingListsOnly,
} from './list-types'

const L = (id: string, list_type: string | null | undefined, is_default = false) => ({ id, name: id, list_type, is_default })

describe('list types', () => {
  it('has exactly the three types of the v3 CHECK, shopping first and default', () => {
    expect(LIST_TYPES).toEqual(['shopping', 'todo', 'other'])
    expect(DEFAULT_LIST_TYPE).toBe('shopping')
    expect(LIST_TYPE_LABELS).toEqual({ shopping: 'Shopping', todo: 'To-do', other: 'Other' })
    expect(LIST_TYPE_ICONS).toEqual({
      shopping: 'cart-outline',
      todo: 'checkbox-marked-outline',
      other: 'format-list-bulleted',
    })
    expect(LIST_TYPE_FILTERS).toEqual(['all', 'shopping', 'todo', 'other'])
  })

  it('isListType accepts only the stored spellings', () => {
    for (const t of LIST_TYPES) expect(isListType(t)).toBe(true)
    for (const bad of ['Shopping', 'to-do', 'grocery', '', null, undefined, 1]) expect(isListType(bad)).toBe(false)
  })

  it('listTypeOf treats a missing type as shopping (pre-v3) and an unknown one as no type', () => {
    expect(listTypeOf({})).toBe('shopping')
    expect(listTypeOf({ list_type: null })).toBe('shopping')
    expect(listTypeOf({ list_type: 'todo' })).toBe('todo')
    expect(listTypeOf({ list_type: 'grocery' })).toBeNull()
  })
})

describe('isShoppingList / shoppingListsOnly', () => {
  it('only shopping lists qualify; to-do, other and unknown never do', () => {
    expect(isShoppingList(L('a', 'shopping'))).toBe(true)
    expect(isShoppingList(L('b', undefined))).toBe(true)
    expect(isShoppingList(L('c', 'todo'))).toBe(false)
    expect(isShoppingList(L('d', 'other'))).toBe(false)
    expect(isShoppingList(L('e', 'grocery'))).toBe(false)
  })

  it('keeps the original order and returns a new array', () => {
    const lists = [L('a', 'todo'), L('b', 'shopping'), L('c', 'other'), L('d', 'shopping')]
    const out = shoppingListsOnly(lists)
    expect(out.map((l) => l.id)).toEqual(['b', 'd'])
    expect(out).not.toBe(lists)
    expect(shoppingListsOnly([])).toEqual([])
  })
})

describe('groceriesTarget (recipe "Add ingredients to list")', () => {
  it('prefers the default shopping list, then the first shopping list', () => {
    expect(groceriesTarget([L('a', 'shopping'), L('b', 'shopping', true)])?.id).toBe('b')
    expect(groceriesTarget([L('a', 'todo'), L('b', 'shopping'), L('c', 'shopping')])?.id).toBe('b')
  })

  it('never targets a to-do or other list, even when it is the default', () => {
    expect(groceriesTarget([L('a', 'todo', true), L('b', 'shopping')])?.id).toBe('b')
    expect(groceriesTarget([L('a', 'todo', true), L('b', 'other')])).toBeNull()
    expect(groceriesTarget([])).toBeNull()
    expect(groceriesTarget(undefined)).toBeNull()
  })
})

describe('Lists screen filter', () => {
  const lists = [L('a', 'shopping'), L('b', 'todo'), L('c', 'other'), L('d', 'shopping')]

  it("'all' keeps every list; a type keeps only that type, in order", () => {
    expect(filterListsByType(lists, 'all').map((l) => l.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(filterListsByType(lists, 'shopping').map((l) => l.id)).toEqual(['a', 'd'])
    expect(filterListsByType(lists, 'todo').map((l) => l.id)).toEqual(['b'])
    expect(filterListsByType(lists, 'other').map((l) => l.id)).toEqual(['c'])
  })

  it('maps chip labels back to types and filters', () => {
    expect(listTypeFromLabel('To-do')).toBe('todo')
    expect(listTypeFromLabel('Shopping')).toBe('shopping')
    expect(listTypeFromLabel('All')).toBeNull()
    expect(listTypeFromLabel(undefined)).toBeNull()
    expect(listTypeFilterFromLabel('All')).toBe('all')
    expect(listTypeFilterFromLabel('Other')).toBe('other')
    expect(listTypeFilterFromLabel(undefined)).toBeNull()
  })
})

describe('filterAfterTypeChange (split view keeps the shown list)', () => {
  const lists = [L('a', 'todo'), L('b', 'shopping')]

  it("switches to 'all' when the shown list's type changed and the filter would hide it", () => {
    expect(filterAfterTypeChange(lists, 'shopping', { id: 'a', list_type: 'shopping' })).toBe('all')
  })

  it('keeps the filter otherwise', () => {
    // The user changed the filter: the shown list's type did not change.
    expect(filterAfterTypeChange(lists, 'shopping', { id: 'a', list_type: 'todo' })).toBe('shopping')
    // Changed, but into the filtered type.
    expect(filterAfterTypeChange(lists, 'todo', { id: 'a', list_type: 'shopping' })).toBe('todo')
    expect(filterAfterTypeChange(lists, 'all', { id: 'a', list_type: 'shopping' })).toBe('all')
    expect(filterAfterTypeChange(lists, 'shopping', null)).toBe('shopping')
    // Deleted list: not this helper's job.
    expect(filterAfterTypeChange(lists, 'other', { id: 'gone', list_type: 'other' })).toBe('other')
  })
})
