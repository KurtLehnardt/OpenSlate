import { describe, expect, it } from 'vitest'
import { listChanges, listPatch, newListRecord } from './listInput'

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

describe('list colour (#249)', () => {
  it('a new list keeps the chosen colour, and has no color key without one', () => {
    expect(newListRecord('h1', { name: 'Food', color: '#14B8A6' })).toEqual({
      household_id: 'h1',
      name: 'Food',
      list_type: 'shopping',
      color: '#14B8A6',
    })
    expect(newListRecord('h1', { name: 'Food', color: null })).not.toHaveProperty('color')
  })

  it('a patch sets a colour, removes it with null, and otherwise leaves it alone', () => {
    expect(listPatch({ color: '#EF4444' })).toEqual({ color: '#EF4444' })
    expect(listPatch({ color: null })).toEqual({ color: null })
    expect(listPatch({ name: 'N' })).not.toHaveProperty('color')
  })
})

describe('listChanges (the Edit list dialog)', () => {
  const opened = { name: 'Food', color: '#14B8A6' }

  it('is null when nothing changed, so nothing is written', () => {
    expect(listChanges(opened, { ...opened })).toBeNull()
    expect(listChanges(opened, { name: '  Food  ', color: opened.color })).toBeNull()
  })

  it('carries only what the person changed, so a change from another device is not undone', () => {
    expect(listChanges(opened, { name: 'Food', color: '#EF4444' })).toEqual({ color: '#EF4444' })
    expect(listChanges(opened, { name: ' Shop ', color: opened.color })).toEqual({ name: 'Shop' })
    expect(listChanges(opened, { name: 'Food', color: null })).toEqual({ color: null })
    expect(listChanges({ name: 'Food', color: null }, { name: 'Shop', color: '#EF4444' })).toEqual({ name: 'Shop', color: '#EF4444' })
  })

  it('an untouched Save leaves a stored name with outer spaces as it is', () => {
    const padded = { name: ' Food ', color: null }
    expect(listChanges(padded, { ...padded })).toBeNull()
    expect(listChanges(padded, { name: ' Food ', color: '#EF4444' })).toEqual({ color: '#EF4444' })
    expect(listChanges(padded, { name: 'Shop ', color: null })).toEqual({ name: 'Shop' })
  })

  it('never renames a list to nothing', () => {
    expect(listChanges(opened, { name: '   ', color: null })).toBeNull()
  })
})
