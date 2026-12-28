/** Which list the grocery tile counts, and what it says (docs/specs/today-screen.md 3.3, 3.5, 12). */
import { describe, expect, it } from 'vitest'
import { groceryList, groceryWords } from './groceries'

const list = (id: string, list_type: string, open = 0, checked = 0, is_default = false) => ({
  id,
  name: `List ${id}`,
  list_type,
  is_default,
  items: [...Array.from({ length: open }, () => ({ checked: false })), ...Array.from({ length: checked }, () => ({ checked: true }))],
})
const chosen = (listId: string) => ({ meal_plan: { list_id: listId } })

describe('groceryList', () => {
  const lists = [list('todo', 'todo', 9), list('first', 'shopping', 2, 3), list('default', 'shopping', 4, 0, true), list('costco', 'shopping', 1)]

  it("is the household's chosen shopping list, else the default one, else the first", () => {
    expect(groceryList(lists, chosen('costco'))).toEqual({ id: 'costco', name: 'List costco', open: 1 })
    expect(groceryList(lists, {})).toEqual({ id: 'default', name: 'List default', open: 4 })
    expect(groceryList(lists, null)).toEqual({ id: 'default', name: 'List default', open: 4 })
    // A choice that is gone, or is no shopping list, falls back.
    expect(groceryList(lists, chosen('gone'))).toEqual({ id: 'default', name: 'List default', open: 4 })
    expect(groceryList(lists, chosen('todo'))).toEqual({ id: 'default', name: 'List default', open: 4 })
    expect(groceryList(lists.slice(0, 2), {})).toEqual({ id: 'first', name: 'List first', open: 2 })
  })

  it('there is none without a shopping list', () => {
    expect(groceryList([], {})).toBeNull()
    expect(groceryList([list('todo', 'todo', 1), list('other', 'other', 1)], {})).toBeNull()
  })

  it('says how much is open', () => {
    expect([0, 1, 7, 128].map(groceryWords)).toEqual(['Nothing to buy', '1 to buy', '7 to buy', '128 to buy'])
  })
})
