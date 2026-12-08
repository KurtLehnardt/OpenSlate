import { describe, expect, it } from 'vitest'
import {
  buildStarChips,
  chipA11yLabel,
  chipBalanceLabel,
  emptyTasksCopy,
  filterTasks,
  hasActiveFilter,
  parseSegment,
  primaryAction,
  resolveMemberFilter,
  selectFilter,
  toggleMemberChip,
} from './tasks-segment'

describe('segments', () => {
  it('parses a segment and falls back to the default', () => {
    expect(parseSegment('rewards')).toBe('rewards')
    expect(parseSegment('tasks')).toBe('tasks')
    expect(parseSegment(['rewards'])).toBe('rewards')
    expect(parseSegment('nope')).toBe('tasks')
    expect(parseSegment(undefined)).toBe('tasks')
    expect(parseSegment(null)).toBe('tasks')
  })
})

describe('primaryAction', () => {
  it('shows Add task on the Tasks segment whatever the role', () => {
    expect(primaryAction('tasks', true)).toBe('add-task')
    expect(primaryAction('tasks', false)).toBe('add-task')
  })

  it('shows New reward on Rewards only when admin controls show', () => {
    expect(primaryAction('rewards', true)).toBe('new-reward')
    expect(primaryAction('rewards', false)).toBeNull()
  })
})

describe('buildStarChips', () => {
  const members = [
    { id: 'a', name: 'Ana', color: '#EF4444' },
    { id: 'b', name: 'Ben', color: '#10B981' },
  ]

  it('keeps member order, fills missing balances with 0 and marks the current member', () => {
    const chips = buildStarChips(members, [{ memberId: 'b', balance: 7 }], 'a')
    expect(chips).toEqual([
      { memberId: 'a', name: 'Ana', color: '#EF4444', stars: 0, isCurrent: true },
      { memberId: 'b', name: 'Ben', color: '#10B981', stars: 7, isCurrent: false },
    ])
  })

  it('handles no balances yet and no current member', () => {
    const chips = buildStarChips(members, undefined, null)
    expect(chips.every((c) => c.stars === 0 && !c.isCurrent)).toBe(true)
  })

  it('ignores balances of members that are not active', () => {
    expect(buildStarChips(members, [{ memberId: 'gone', balance: 9 }], null)).toHaveLength(2)
  })
})

describe('member chip and filter bar', () => {
  it('toggles the member on and off', () => {
    expect(toggleMemberChip({ filter: 'all', memberId: null }, 'a')).toEqual({ filter: 'all', memberId: 'a' })
    expect(toggleMemberChip({ filter: 'all', memberId: 'a' }, 'a')).toEqual({ filter: 'all', memberId: null })
    expect(toggleMemberChip({ filter: 'all', memberId: 'a' }, 'b')).toEqual({ filter: 'all', memberId: 'b' })
  })

  it('leaves My Tasks when a member is picked, keeps categories', () => {
    expect(toggleMemberChip({ filter: 'mine', memberId: null }, 'a')).toEqual({ filter: 'all', memberId: 'a' })
    expect(toggleMemberChip({ filter: 'Chores', memberId: null }, 'a')).toEqual({ filter: 'Chores', memberId: 'a' })
  })

  it('clears the member when My Tasks is picked, keeps it for other entries', () => {
    expect(selectFilter({ filter: 'all', memberId: 'a' }, 'mine')).toEqual({ filter: 'mine', memberId: null })
    expect(selectFilter({ filter: 'all', memberId: 'a' }, 'Chores')).toEqual({ filter: 'Chores', memberId: 'a' })
    expect(selectFilter({ filter: 'mine', memberId: null }, 'all')).toEqual({ filter: 'all', memberId: null })
  })

  it('clears a member filter whose member is gone', () => {
    expect(resolveMemberFilter('a', ['a', 'b'])).toBe('a')
    expect(resolveMemberFilter('a', ['b'])).toBeNull()
    expect(resolveMemberFilter(null, ['b'])).toBeNull()
  })
})

describe('filterTasks', () => {
  const tasks = [
    { id: '1', assigned_member_id: 'a', category: 'Chores' },
    { id: '2', assigned_member_id: 'b', category: 'Chores' },
    { id: '3', assigned_member_id: 'a', category: 'School' },
    { id: '4', assigned_member_id: null, category: null },
  ]
  const ids = (state: Parameters<typeof filterTasks>[1], me: string | null = 'a') =>
    filterTasks(tasks, state, me).map((t) => t.id)

  it('returns everything for all', () => {
    expect(ids({ filter: 'all', memberId: null })).toEqual(['1', '2', '3', '4'])
  })

  it('filters mine and categories', () => {
    expect(ids({ filter: 'mine', memberId: null })).toEqual(['1', '3'])
    expect(ids({ filter: 'Chores', memberId: null })).toEqual(['1', '2'])
    expect(ids({ filter: 'mine', memberId: null }, null)).toEqual([])
  })

  it('combines a category with a member', () => {
    expect(ids({ filter: 'Chores', memberId: 'b' })).toEqual(['2'])
    expect(ids({ filter: 'all', memberId: 'a' })).toEqual(['1', '3'])
  })

  it('does not mutate the input', () => {
    const copy = [...tasks]
    filterTasks(tasks, { filter: 'all', memberId: null }, 'a')
    expect(tasks).toEqual(copy)
  })
})

describe('empty copy', () => {
  it('says no tasks yet only without filters', () => {
    expect(hasActiveFilter({ filter: 'all', memberId: null })).toBe(false)
    expect(emptyTasksCopy({ filter: 'all', memberId: null }).title).toBe('No tasks yet')
  })

  it('says no match when a filter is active', () => {
    expect(hasActiveFilter({ filter: 'mine', memberId: null })).toBe(true)
    expect(hasActiveFilter({ filter: 'all', memberId: 'a' })).toBe(true)
    expect(emptyTasksCopy({ filter: 'Chores', memberId: null }).title).toBe('No tasks match these filters')
  })
})

describe('chip labels', () => {
  const chip = { memberId: 'a', name: 'Ana', color: '#000', stars: 1, isCurrent: true }
  it('names the member and stars for a display-only chip', () => {
    expect(chipBalanceLabel(chip)).toBe('Ana (you), 1 star')
  })

  it('adds the action for a tappable chip', () => {
    expect(chipA11yLabel(chip, false)).toBe('Ana (you), 1 star. Tap to show their tasks')
    expect(chipA11yLabel({ ...chip, isCurrent: false, stars: 3 }, true)).toBe(
      'Ana, 3 stars. Showing their tasks. Tap to show all',
    )
  })
})

describe('filterTasks with several members (schema v4)', () => {
  const tasks = [
    { id: 'a', assigned_member_id: 'ann', memberIds: ['ann', 'bo'], category: 'kitchen' },
    { id: 'b', assigned_member_id: 'bo', memberIds: ['bo'], category: null },
    { id: 'c', assigned_member_id: null, memberIds: [], category: 'kitchen' },
    { id: 'd', assigned_member_id: 'cy', category: null }, // no memberIds: the legacy column counts
  ]
  const ids = (xs: { id: string }[]) => xs.map((x) => x.id)

  it('a member chip matches every task that member is in, not only the first member', () => {
    expect(ids(filterTasks(tasks, { filter: 'all', memberId: 'bo' }, null))).toEqual(['a', 'b'])
    expect(ids(filterTasks(tasks, { filter: 'all', memberId: 'cy' }, null))).toEqual(['d'])
  })

  it("'mine' includes shared tasks, and combines with categories as before", () => {
    expect(ids(filterTasks(tasks, { filter: 'mine', memberId: null }, 'bo'))).toEqual(['a', 'b'])
    expect(ids(filterTasks(tasks, { filter: 'kitchen', memberId: 'bo' }, null))).toEqual(['a'])
  })
})
