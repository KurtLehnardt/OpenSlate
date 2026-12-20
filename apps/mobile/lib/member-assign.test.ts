import { describe, expect, it } from 'vitest'
import { assignedIds, assigneesLabel, joinNames, membersFor, pickerInitialIds, toggleMemberId, visibleAvatars } from './member-assign'

describe('member-assign', () => {
  it('toggleMemberId appends or removes without reordering', () => {
    expect(toggleMemberId([], 'a')).toEqual(['a'])
    expect(toggleMemberId(['a'], 'b')).toEqual(['a', 'b'])
    expect(toggleMemberId(['a', 'b', 'c'], 'b')).toEqual(['a', 'c'])
    expect(toggleMemberId(['a'], 'a')).toEqual([])
  })

  it('assignedIds prefers memberIds and falls back to the legacy column', () => {
    expect(assignedIds({ memberIds: ['b', 'a'] }, 'b')).toEqual(['b', 'a'])
    expect(assignedIds({ memberIds: [] }, 'a')).toEqual(['a'])
    expect(assignedIds({}, null)).toEqual([])
    expect(assignedIds({ memberIds: null }, undefined)).toEqual([])
  })

  it('pickerInitialIds drops members that are no longer active, keeping the order', () => {
    const active = [{ id: 'a' }, { id: 'c' }]
    expect(pickerInitialIds({ memberIds: ['c', 'gone', 'a'] }, 'c', active)).toEqual(['c', 'a'])
    expect(pickerInitialIds({}, 'gone', active)).toEqual([])
    expect(pickerInitialIds({ memberIds: [] }, 'a', active)).toEqual(['a'])
  })

  it('membersFor keeps the id order and skips unknown ids', () => {
    const ms = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    expect(membersFor(['c', 'x', 'a'], ms)).toEqual([{ id: 'c' }, { id: 'a' }])
  })

  it('joinNames and assigneesLabel read naturally', () => {
    expect(joinNames([])).toBe('')
    expect(joinNames(['Ann'])).toBe('Ann')
    expect(joinNames(['Ann', 'Bo'])).toBe('Ann and Bo')
    expect(joinNames(['Ann', 'Bo', 'Cy'])).toBe('Ann, Bo and Cy')
    expect(assigneesLabel([])).toBe('Unassigned')
    expect(assigneesLabel(['Ann', 'Bo'])).toBe('Assigned to Ann and Bo')
  })

  it('visibleAvatars shows up to max, else max - 1 plus a count', () => {
    expect(visibleAvatars([1, 2, 3])).toEqual({ shown: [1, 2, 3], extra: 0 })
    expect(visibleAvatars([1, 2, 3, 4, 5])).toEqual({ shown: [1, 2], extra: 3 })
    expect(visibleAvatars([1, 2], 1)).toEqual({ shown: [1], extra: 1 })
    expect(visibleAvatars([])).toEqual({ shown: [], extra: 0 })
  })
})
