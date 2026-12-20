import { describe, expect, it } from 'vitest'
import { isCompletedToday } from './taskDay'
import { isSkippedFor, memberProgress, progressLabel, todayState, type ProgressMember, type ProgressTask } from './task-progress'

// Household in New York (UTC-5 in December): its day 2026-12-10 is 05:00Z to 05:00Z.
const TZ = 'America/New_York'
const NOW = new Date('2026-12-10T17:00:00Z') // noon on the 10th
const TODAY = '2026-12-10T15:00:00.000Z'
const YESTERDAY = '2026-12-10T04:59:59.000Z' // 23:59:59 on the 9th, New York
const START = '2026-12-10T05:00:00.000Z' // 00:00:00 on the 10th, New York

const ann: ProgressMember = { id: 'ann', name: 'Ann', color: '#f00' }
const ben: ProgressMember = { id: 'ben', name: 'Ben', color: '#0f0' }
const cy: ProgressMember = { id: 'cy', name: 'Cy', color: '#00f', deleted_at: '2026-11-01T00:00:00.000Z' }

let n = 0
function task(over: Partial<ProgressTask> & { by?: Array<[string, string]> } = {}): ProgressTask {
  const { by, ...rest } = over
  return {
    id: `t${++n}`,
    assigned_member_id: null,
    memberIds: null,
    completions: (by ?? []).map(([member_id, completed_at]) => ({ member_id, completed_at })),
    ...rest,
  }
}
const find = (r: ReturnType<typeof memberProgress>, id: string) => r.find((p) => p.memberId === id)!

describe('memberProgress', () => {
  it('counts single-member chores done today out of assigned', () => {
    const tasks = [
      task({ assigned_member_id: 'ann', by: [['ann', TODAY]] }),
      task({ assigned_member_id: 'ann' }),
      task({ assigned_member_id: 'ann' }),
      task({ assigned_member_id: 'ben', by: [['ben', TODAY]] }),
    ]
    const r = memberProgress(tasks, [ann, ben], TZ, NOW)
    expect(find(r, 'ann')).toMatchObject({ done: 1, total: 3, percent: 33, a11yLabel: 'Ann: 1 of 3 chores done' })
    expect(find(r, 'ben')).toMatchObject({ done: 1, total: 1, percent: 100, a11yLabel: 'Ben: 1 of 1 chore done' })
  })

  it('counts a shared chore once per member, done only for the member who did it', () => {
    const shared = task({ assigned_member_id: 'ann', memberIds: ['ann', 'ben'], by: [['ben', TODAY]] })
    const r = memberProgress([shared], [ann, ben], TZ, NOW)
    expect(find(r, 'ann')).toMatchObject({ done: 0, total: 1 })
    expect(find(r, 'ben')).toMatchObject({ done: 1, total: 1 })
  })

  it('ignores a completion by a non-member of a shared chore', () => {
    const shared = task({ memberIds: ['ann', 'ben'], by: [['dad', TODAY]] })
    const r = memberProgress([shared], [ann, ben], TZ, NOW)
    expect(find(r, 'ann').done).toBe(0)
    expect(find(r, 'ben').done).toBe(0)
  })

  it('leaves unassigned chores out of every bar', () => {
    const tasks = [task({ by: [['ann', TODAY]] }), task(), task({ assigned_member_id: 'ben' })]
    const r = memberProgress(tasks, [ann, ben], TZ, NOW)
    expect(find(r, 'ann')).toMatchObject({ done: 0, total: 0, percent: 0, a11yLabel: 'Ann: no chores today' })
    expect(find(r, 'ben')).toMatchObject({ done: 0, total: 1 })
  })

  it('gives soft-deleted members no bar and treats chores only they had as unassigned', () => {
    const tasks = [
      task({ assigned_member_id: 'cy', by: [['cy', TODAY]] }), // only a removed member: unassigned
      task({ memberIds: ['cy', 'ann'], by: [['cy', TODAY]] }), // shared with a removed member: Ann alone
      task({ memberIds: ['cy', 'ann'], by: [['ann', TODAY]] }),
    ]
    const r = memberProgress(tasks, [ann, cy], TZ, NOW)
    expect(r.map((p) => p.memberId)).toEqual(['ann'])
    // The shared chore is single-member for Ann now: done when anyone completed it today.
    expect(r[0]).toMatchObject({ done: 2, total: 2 })
  })

  it('counts a recurring chore only for its completions today, so it starts each day undone', () => {
    // Recurrence is a label only on mobile (there are no occurrences): the day window alone resets it.
    const daily = { recurrence: 'daily', ...task({ assigned_member_id: 'ann', by: [['ann', '2026-12-09T16:00:00.000Z'], ['ann', '2026-12-08T16:00:00.000Z']] }) }
    expect(daily.recurrence).toBe('daily')
    expect(find(memberProgress([daily], [ann], TZ, NOW), 'ann')).toMatchObject({ done: 0, total: 1 })
    const doneToday = { ...daily, completions: [...daily.completions, { member_id: 'ann', completed_at: TODAY }] }
    expect(find(memberProgress([doneToday], [ann], TZ, NOW), 'ann')).toMatchObject({ done: 1, total: 1 })
  })

  it('rolls over at the household midnight, not the UTC or device midnight', () => {
    const t = task({ assigned_member_id: 'ann', by: [['ann', YESTERDAY]] })
    expect(find(memberProgress([t], [ann], TZ, NOW), 'ann').done).toBe(0)
    const atStart = task({ assigned_member_id: 'ann', by: [['ann', START]] })
    expect(find(memberProgress([atStart], [ann], TZ, NOW), 'ann').done).toBe(1)
    // The same completion is "today" until the next household midnight, then it is yesterday.
    expect(find(memberProgress([atStart], [ann], TZ, new Date('2026-12-11T04:59:59Z')), 'ann').done).toBe(1)
    expect(find(memberProgress([atStart], [ann], TZ, new Date('2026-12-11T05:00:00Z')), 'ann').done).toBe(0)
  })

  it('follows the household zone across the date line', () => {
    // Auckland (UTC+13 in December): its day 2026-12-11 starts at 2026-12-10T11:00Z.
    const t = task({ assigned_member_id: 'ann', by: [['ann', '2026-12-10T10:59:00.000Z']] })
    expect(find(memberProgress([t], [ann], 'Pacific/Auckland', new Date('2026-12-10T12:00:00Z')), 'ann').done).toBe(0)
    expect(find(memberProgress([t], [ann], 'Pacific/Auckland', new Date('2026-12-10T10:59:30Z')), 'ann').done).toBe(1)
  })

  it('handles no tasks, no members and a blank name', () => {
    expect(memberProgress([], [ann], TZ, NOW)).toEqual([
      { memberId: 'ann', name: 'Ann', color: '#f00', done: 0, total: 0, percent: 0, a11yLabel: 'Ann: no chores today' },
    ])
    expect(memberProgress([task()], [], TZ, NOW)).toEqual([])
    expect(memberProgress([], [{ id: 'x', name: '  ' }], TZ, NOW)[0]).toMatchObject({ name: 'Someone', color: null })
  })
})

describe('agreement with the tasks query', () => {
  // hooks/queries/useTasksQuery.ts derives isCompletedToday / completedTodayBy with taskDay.isCompletedToday.
  const cases: Array<[string, string, Date, string[]]> = [
    ['New York', TZ, NOW, [TODAY, YESTERDAY, START, '2026-12-11T05:00:00.000Z']],
    ['Auckland', 'Pacific/Auckland', new Date('2026-12-10T12:00:00Z'), ['2026-12-10T10:59:00.000Z', '2026-12-10T11:00:00.000Z', '2026-12-11T10:59:59.000Z']],
    ['Tokyo', 'Asia/Tokyo', new Date('2026-12-10T20:00:00Z'), ['2026-12-09T15:00:00.000Z', '2026-12-10T14:59:59.000Z']],
  ]
  for (const [name, tz, now, stamps] of cases) {
    it(`todayState matches the query's rule in ${name}`, () => {
      for (const stamp of stamps) {
        const completions = [{ member_id: 'ann', completed_at: stamp }]
        const queryDone = isCompletedToday(completions.map((c) => c.completed_at), tz, now)
        const queryBy = completions.filter((c) => isCompletedToday([c.completed_at], tz, now)).map((c) => c.member_id)
        expect(todayState({ completions }, tz, now)).toEqual({ isCompletedToday: queryDone, completedTodayBy: queryBy, skippedTodayBy: [] })
        const bar = memberProgress([task({ assigned_member_id: 'ann', completions })], [ann], tz, now)[0]
        expect(bar.done).toBe(queryDone ? 1 : 0)
      }
    })
  }
})

describe('todayState / progressLabel', () => {
  it('ignores malformed timestamps', () => {
    expect(todayState({ completions: [{ member_id: 'ann', completed_at: 'nope' }] }, TZ, NOW)).toEqual({
      isCompletedToday: false,
      completedTodayBy: [],
      skippedTodayBy: [],
    })
  })
  it('reads naturally', () => {
    expect(progressLabel('Ann', 3, 5)).toBe('Ann: 3 of 5 chores done')
    expect(progressLabel('Ann', 0, 1)).toBe('Ann: 0 of 1 chore done')
  })
})

describe('skipped for today (schema v9)', () => {
  const sk = (member_id: string, at = '2026-12-10T15:00:00.000Z', status: 'done' | 'skipped' = 'skipped') => ({ member_id, completed_at: at, status })

  it('counts as handled in todayState and in the bars, and is listed apart', () => {
    const state = todayState({ completions: [sk('ann'), sk('bo', undefined, 'done')] }, TZ, NOW)
    expect(state).toMatchObject({ isCompletedToday: true, skippedTodayBy: ['ann'] })
    expect(new Set(state.completedTodayBy)).toEqual(new Set(['ann', 'bo']))
    const bars = memberProgress([task({ assigned_member_id: 'ann', completions: [sk('ann')] })], [ann], TZ, NOW)
    expect(bars[0]).toMatchObject({ done: 1, total: 1 })
  })

  it('a member with a done row and a skip on the same day is not skipped', () => {
    expect(todayState({ completions: [sk('ann'), sk('ann', '2026-12-10T16:00:00.000Z', 'done')] }, TZ, NOW).skippedTodayBy).toEqual([])
  })

  it('isSkippedFor: own row for a shared member, every handled row otherwise', () => {
    const active = ['ann', 'bo']
    const shared = { assigned_member_id: 'ann', memberIds: ['ann', 'bo'] }
    const both = { ...shared, ...todayState({ completions: [sk('ann'), sk('bo', undefined, 'done')] }, TZ, NOW) }
    expect(isSkippedFor(both, 'ann', active)).toBe(true)
    expect(isSkippedFor(both, 'bo', active)).toBe(false)
    expect(isSkippedFor(both, 'mom', active)).toBe(false) // not every member skipped
    const single = { assigned_member_id: 'ann', memberIds: ['ann'] }
    expect(isSkippedFor({ ...single, ...todayState({ completions: [sk('ann')] }, TZ, NOW) }, 'mom', active)).toBe(true)
    expect(isSkippedFor({ ...single, ...todayState({ completions: [] }, TZ, NOW) }, 'ann', active)).toBe(false)
  })
})
