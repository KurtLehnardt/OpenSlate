import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SEGMENT,
  SEGMENTS,
  buildStarChips,
  chipA11yLabel,
  parseSegment,
  primaryAction,
  resolveMemberFilter,
  toggleMemberFilter,
} from './tasks-segment'

describe('segments', () => {
  it('defaults to tasks and lists tasks before rewards', () => {
    expect(DEFAULT_SEGMENT).toBe('tasks')
    expect(SEGMENTS.map((s) => s.key)).toEqual(['tasks', 'rewards'])
  })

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

describe('member filter', () => {
  it('toggles on and off', () => {
    expect(toggleMemberFilter(null, 'a')).toBe('a')
    expect(toggleMemberFilter('a', 'a')).toBeNull()
    expect(toggleMemberFilter('a', 'b')).toBe('b')
  })

  it('clears a filter whose member is gone', () => {
    expect(resolveMemberFilter('a', ['a', 'b'])).toBe('a')
    expect(resolveMemberFilter('a', ['b'])).toBeNull()
    expect(resolveMemberFilter(null, ['b'])).toBeNull()
  })
})

describe('chipA11yLabel', () => {
  const chip = { memberId: 'a', name: 'Ana', color: '#000', stars: 1, isCurrent: true }
  it('names the member, stars and the action', () => {
    expect(chipA11yLabel(chip, false)).toBe('Ana (you), 1 star. Tap to show their tasks')
    expect(chipA11yLabel({ ...chip, isCurrent: false, stars: 3 }, true)).toBe(
      'Ana, 3 stars. Showing their tasks. Tap to show all',
    )
  })
})
