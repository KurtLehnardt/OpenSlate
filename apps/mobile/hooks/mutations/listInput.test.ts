import { describe, expect, it } from 'vitest'
import { listPatch, newListRecord } from './listInput'

describe('newListRecord', () => {
  it('a bare name (older callers) makes a shopping list', () => {
    expect(newListRecord('h1', 'Groceries')).toEqual({ household_id: 'h1', name: 'Groceries', list_type: 'shopping' })
  })

  it('passes the chosen type through and defaults a missing one to shopping', () => {
    expect(newListRecord('h1', { name: 'Chores', list_type: 'todo' })).toEqual({
      household_id: 'h1',
      name: 'Chores',
      list_type: 'todo',
    })
    expect(newListRecord('h1', { name: 'X' }).list_type).toBe('shopping')
  })
})

describe('listPatch', () => {
  it('sends only the fields being changed', () => {
    expect(listPatch({ name: 'New' })).toEqual({ name: 'New' })
    expect(listPatch({ list_type: 'other' })).toEqual({ list_type: 'other' })
    expect(listPatch({ name: 'N', list_type: 'todo' })).toEqual({ name: 'N', list_type: 'todo' })
    expect(listPatch({})).toEqual({})
  })
})
