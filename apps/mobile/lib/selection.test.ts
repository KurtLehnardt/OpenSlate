import { describe, expect, it } from 'vitest'
import { resolveSelection, selectionAfterDelete } from './selection'

describe('resolveSelection', () => {
  it('returns null for an empty list', () => {
    expect(resolveSelection([], null)).toBeNull()
    expect(resolveSelection([], 'a')).toBeNull()
  })

  it('selects the first item when nothing is selected', () => {
    expect(resolveSelection(['a', 'b', 'c'], null)).toBe('a')
  })

  it('keeps the selection while the item is still present', () => {
    expect(resolveSelection(['a', 'b', 'c'], 'b')).toBe('b')
    expect(resolveSelection(['a', 'b', 'c'], 'c')).toBe('c')
  })

  it('keeps the selection when the list is reordered or grows', () => {
    expect(resolveSelection(['c', 'x', 'b', 'a'], 'b')).toBe('b')
  })

  it('falls back to the first item when the selected item was deleted', () => {
    expect(resolveSelection(['a', 'c'], 'b')).toBe('a')
  })

  it('falls back to the new first item when the first item was deleted', () => {
    expect(resolveSelection(['b', 'c'], 'a')).toBe('b')
  })

  it('returns null when the last item was deleted', () => {
    expect(resolveSelection([], 'a')).toBeNull()
  })
})

describe('selectionAfterDelete', () => {
  it('picks the first remaining item, skipping the deleted one', () => {
    expect(selectionAfterDelete(['a', 'b', 'c'], 'a')).toBe('b')
    expect(selectionAfterDelete(['a', 'b', 'c'], 'b')).toBe('a')
  })

  it('returns null when the deleted item was the only one', () => {
    expect(selectionAfterDelete(['a'], 'a')).toBeNull()
  })

  it('ignores an id that is not in the list', () => {
    expect(selectionAfterDelete(['a', 'b'], 'z')).toBe('a')
  })
})
