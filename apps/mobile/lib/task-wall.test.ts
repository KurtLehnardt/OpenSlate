import { describe, expect, it } from 'vitest'
import { ANYONE_COLUMN_ID, WALL_COLUMN_MAX_WIDTH, WALL_COLUMN_MIN_WIDTH, buildWallColumns, createInFlight, wallColumnWidth, wallItemLabel, wallTapHint, wallTapRoute } from './task-wall'
import type { ProgressMember, ProgressTask } from './task-progress'

const TZ = 'America/New_York'
const NOW = new Date('2026-12-10T17:00:00Z')
const TODAY = '2026-12-10T15:00:00.000Z'
const YESTERDAY = '2026-12-09T15:00:00.000Z'

const ann: ProgressMember = { id: 'ann', name: 'Ann', color: '#f00' }
const ben: ProgressMember = { id: 'ben', name: 'Ben', color: '#0f0' }
const cy: ProgressMember = { id: 'cy', name: 'Cy', color: '#00f', deleted_at: '2026-11-01T00:00:00.000Z' }

const t = (id: string, over: Partial<ProgressTask> & { by?: Array<[string, string]> } = {}): ProgressTask => {
  const { by, ...rest } = over
  return {
    id,
    assigned_member_id: null,
    memberIds: null,
    completions: (by ?? []).map(([member_id, completed_at]) => ({ member_id, completed_at })),
    ...rest,
  }
}

describe('buildWallColumns', () => {
  it('has a column per active member in order, then Anyone for unassigned chores', () => {
    const cols = buildWallColumns(
      [
        t('a1', { assigned_member_id: 'ann', by: [['ann', TODAY]] }),
        t('a2', { assigned_member_id: 'ann' }),
        t('b1', { assigned_member_id: 'ben', by: [['ben', YESTERDAY]] }),
        t('x1', { by: [['ben', TODAY]] }),
        t('x2'),
        t('c1', { assigned_member_id: 'cy' }), // only a removed member: unassigned
      ],
      [ann, ben, cy],
      TZ,
      NOW,
    )
    expect(cols.map((c) => c.id)).toEqual(['ann', 'ben', ANYONE_COLUMN_ID])
    expect(cols[0]).toMatchObject({ done: 1, total: 2, a11yLabel: 'Ann: 1 of 2 chores done' })
    expect(cols[0].items.map((i) => [i.task.id, i.done])).toEqual([['a1', true], ['a2', false]])
    expect(cols[1]).toMatchObject({ done: 0, total: 1 }) // yesterday's tick does not count
    expect(cols[2]).toMatchObject({ memberId: null, name: 'Anyone', done: 1, total: 3, percent: 33 })
    expect(cols[2].items.map((i) => i.task.id)).toEqual(['x1', 'x2', 'c1'])
  })

  it('shows a shared chore in each member column, done per member', () => {
    const cols = buildWallColumns([t('s', { memberIds: ['ann', 'ben'], by: [['ann', TODAY]] })], [ann, ben], TZ, NOW)
    expect(cols.map((c) => c.items[0].done)).toEqual([true, false])
  })

  it('keeps a member with no chores and omits Anyone when everything is assigned', () => {
    const cols = buildWallColumns([t('a1', { assigned_member_id: 'ann' })], [ann, ben], TZ, NOW)
    expect(cols.map((c) => c.id)).toEqual(['ann', 'ben'])
    expect(cols[1]).toMatchObject({ total: 0, items: [], a11yLabel: 'Ben: no chores today' })
  })

  it('starts a recurring chore undone after the household midnight', () => {
    const task = t('r', { assigned_member_id: 'ann', by: [['ann', TODAY]] })
    const before = buildWallColumns([task], [ann], TZ, new Date('2026-12-11T04:59:00Z'))
    const after = buildWallColumns([task], [ann], TZ, new Date('2026-12-11T05:00:00Z'))
    expect(before[0].done).toBe(1)
    expect(after[0].done).toBe(0)
  })

  it('is empty with no members and no chores', () => {
    expect(buildWallColumns([], [], TZ, NOW)).toEqual([])
  })
})

describe('wallTapRoute', () => {
  const active = ['ann', 'ben']
  const own = { assigned_member_id: 'ann', memberIds: null }

  it('ignores a chore already done in that column', () => {
    expect(wallTapRoute({ task: own, columnMemberId: 'ann', done: true, viewerId: 'ann', activeMemberIds: active })).toEqual({
      kind: 'ignore',
      reason: 'done',
    })
  })

  it('completes in the viewer\'s own column with no sheet', () => {
    expect(wallTapRoute({ task: own, columnMemberId: 'ann', done: false, viewerId: 'ann', activeMemberIds: active })).toEqual({
      kind: 'complete',
      memberId: 'ann',
    })
  })

  it('completes a shared chore for the viewer in their own column', () => {
    const shared = { assigned_member_id: 'ann', memberIds: ['ann', 'ben'] }
    expect(wallTapRoute({ task: shared, columnMemberId: 'ben', done: false, viewerId: 'ben', activeMemberIds: active })).toEqual({
      kind: 'complete',
      memberId: 'ben',
    })
  })

  it('opens Mark done for… with the column member preselected in another member\'s column', () => {
    expect(wallTapRoute({ task: own, columnMemberId: 'ann', done: false, viewerId: 'ben', activeMemberIds: active })).toEqual({
      kind: 'sheet',
      preselectId: 'ann',
    })
    // A viewer who is a co-assignee of a shared chore still does not credit themselves in someone else's column.
    const shared = { assigned_member_id: 'ann', memberIds: ['ann', 'ben'] }
    expect(wallTapRoute({ task: shared, columnMemberId: 'ann', done: false, viewerId: 'ben', activeMemberIds: active })).toEqual({
      kind: 'sheet',
      preselectId: 'ann',
    })
  })

  it('opens the sheet when nobody is the device\'s current member', () => {
    expect(wallTapRoute({ task: own, columnMemberId: 'ann', done: false, viewerId: null, activeMemberIds: active })).toEqual({
      kind: 'sheet',
      preselectId: 'ann',
    })
  })

  it('opens the sheet with nobody preselected from the Anyone column, even for a member viewer', () => {
    const open = { assigned_member_id: null, memberIds: null }
    expect(wallTapRoute({ task: open, columnMemberId: null, done: false, viewerId: 'ann', activeMemberIds: active })).toEqual({
      kind: 'sheet',
      preselectId: null,
    })
  })

  it('ignores a column whose member is no longer active', () => {
    expect(wallTapRoute({ task: own, columnMemberId: 'cy', done: false, viewerId: 'cy', activeMemberIds: active })).toEqual({
      kind: 'ignore',
      reason: 'unavailable',
    })
  })
})

describe('wallItemLabel', () => {
  it("reads title, whose chore it is, stars and state (issue #366)", () => {
    expect(wallItemLabel('Bins', 2, false, 'Ann')).toBe("Bins, Ann's chore, 2 stars, not done")
    expect(wallItemLabel('Bins', 1, true, 'Ann')).toBe("Bins, Ann's chore, 1 star, done today")
    expect(wallItemLabel('Bins', -3, false, 'Ann')).toBe("Bins, Ann's chore, 0 stars, not done")
  })
  it('names the Anyone column and a name ending in s', () => {
    expect(wallItemLabel('Bins', 2, false, 'Anyone')).toBe("Bins, anyone's chore, 2 stars, not done")
    expect(wallItemLabel('Bins', 2, false, 'James')).toBe("Bins, James' chore, 2 stars, not done")
    expect(wallItemLabel('Bins', 2, false, '  ')).toBe("Bins, Someone's chore, 2 stars, not done")
  })
})

describe('wallColumnWidth', () => {
  it('shares the width when the columns fit, in landscape and in portrait', () => {
    expect(wallColumnWidth(1180, 4, 16, 16)).toBe(275) // (1180 - 32 - 48) / 4
    expect(wallColumnWidth(820, 2, 16, 16)).toBe(386) // (820 - 32 - 16) / 2
  })
  it('fits three columns in an 834pt wide iPad portrait without scrolling', () => {
    const w = wallColumnWidth(834, 3, 16, 16)
    expect(w).toBe(256) // (834 - 32 - 32) / 3
    expect(w * 3 + 16 * 2 + 16 * 2).toBeLessThanOrEqual(834)
  })
  it('keeps the minimum (and scrolls) when there are too many members', () => {
    expect(wallColumnWidth(820, 6, 16, 16)).toBe(WALL_COLUMN_MIN_WIDTH)
    expect(wallColumnWidth(820, 4, 16, 16)).toBe(WALL_COLUMN_MIN_WIDTH) // 185 is under the minimum
  })
  it('caps a lone member\'s column', () => {
    expect(wallColumnWidth(1180, 1, 16, 16)).toBe(WALL_COLUMN_MAX_WIDTH)
  })
  it('survives no columns and a bad width', () => {
    expect(wallColumnWidth(1000, 0, 16, 16)).toBe(WALL_COLUMN_MIN_WIDTH)
    expect(wallColumnWidth(Number.NaN, 3, 16, 16)).toBe(WALL_COLUMN_MIN_WIDTH)
  })
})

describe('wallTapHint', () => {
  it('says what a double tap does for each route', () => {
    expect(wallTapHint({ kind: 'complete', memberId: 'ann' })).toBe('Double tap to mark done')
    expect(wallTapHint({ kind: 'sheet', preselectId: 'ann' })).toMatch(/choose who did it.*PIN/)
    expect(wallTapHint({ kind: 'ignore', reason: 'done' })).toBeUndefined()
  })
  it('names the member, and never mentions a PIN on a shared display (issue #366)', () => {
    expect(wallTapHint({ kind: 'complete', memberId: 'ann' }, { memberName: 'Ann', deviceMode: 'shared' })).toBe('Double tap to mark done for Ann')
    expect(wallTapHint({ kind: 'sheet', preselectId: null }, { deviceMode: 'shared' })).toBe('Double tap to choose who did it')
    expect(wallTapHint({ kind: 'sheet', preselectId: null }, { deviceMode: 'personal' })).toMatch(/PIN/)
  })
})

describe('createInFlight', () => {
  const deferred = () => {
    let resolve!: () => void
    let reject!: (e: unknown) => void
    const promise = new Promise<void>((res, rej) => {
      resolve = res
      reject = rej
    })
    return { promise, resolve, reject }
  }
  const tick = () => new Promise((r) => setTimeout(r, 0))

  it('drops a second tap on the same chore but not a tap on another chore', async () => {
    const f = createInFlight()
    const a = deferred()
    const runs: string[] = []
    expect(f.start('t1:ann', () => (runs.push('t1'), a.promise), () => undefined)).toBe(true)
    expect(f.start('t1:ann', () => (runs.push('t1 again'), a.promise), () => undefined)).toBe(false)
    // The first chore is still running: a rapid tap on a second chore must go through.
    expect(f.start('t2:ann', () => (runs.push('t2'), Promise.resolve()), () => undefined)).toBe(true)
    expect(runs).toEqual(['t1', 't2'])
    a.resolve()
    await tick()
    expect(f.has('t1:ann')).toBe(false)
    expect(f.start('t1:ann', () => Promise.resolve(), () => undefined)).toBe(true)
  })

  it('reports each failure once and frees the key', async () => {
    const f = createInFlight()
    const errors: unknown[] = []
    const d = deferred()
    f.start('t1:ann', () => d.promise, (e) => errors.push(e))
    d.reject(new Error('boom'))
    await tick()
    expect(errors).toHaveLength(1)
    expect(f.has('t1:ann')).toBe(false)
    f.start('t2:ann', () => { throw new Error('sync') }, (e) => errors.push(e))
    expect(errors).toHaveLength(2)
    expect(f.has('t2:ann')).toBe(false)
  })
})

describe('skipped chores on the wall (schema v9)', () => {
  const skip = (member_id: string) => ({ member_id, completed_at: TODAY, status: 'skipped' as const })

  it('count as handled in the column, and say "skipped" rather than "done"', () => {
    const cols = buildWallColumns(
      [
        t('a1', { assigned_member_id: 'ann', completions: [skip('ann')] }),
        t('s1', { assigned_member_id: 'ann', memberIds: ['ann', 'ben'], completions: [skip('ann'), { member_id: 'ben', completed_at: TODAY }] }),
        t('x1', { completions: [skip('ben')] }),
      ],
      [ann, ben],
      TZ,
      NOW,
    )
    const byId = Object.fromEntries(cols.map((c) => [c.id, c]))
    expect(byId.ann).toMatchObject({ done: 2, total: 2 })
    expect(byId.ann.items.map((i) => [i.task.id, i.done, i.skipped])).toEqual([
      ['a1', true, true],
      ['s1', true, true],
    ])
    expect(byId.ben.items.map((i) => [i.task.id, i.done, i.skipped])).toEqual([['s1', true, false]])
    // A skip of an unassigned chore handles it for the skipper only (review M4): still open for Anyone.
    expect(byId[ANYONE_COLUMN_ID].items.map((i) => [i.done, i.skipped])).toEqual([[false, false]])
    expect(wallItemLabel('Bins', 2, true, 'Ann', true)).toBe("Bins, Ann's chore, 2 stars, skipped today")
  })
})

describe('a chore that is not due today (review M6)', () => {
  it('cannot be done from the wall, in any column', () => {
    const base = { task: { assigned_member_id: 'ann', memberIds: ['ann'] }, done: false, viewerId: 'ann', activeMemberIds: ['ann', 'ben'], dueToday: false }
    expect(wallTapRoute({ ...base, columnMemberId: 'ann' })).toEqual({ kind: 'ignore', reason: 'not-due' })
    expect(wallTapRoute({ ...base, columnMemberId: 'ben' })).toEqual({ kind: 'ignore', reason: 'not-due' })
    expect(wallTapRoute({ ...base, columnMemberId: null })).toEqual({ kind: 'ignore', reason: 'not-due' })
    expect(wallTapRoute({ ...base, columnMemberId: 'ann', dueToday: true })).toEqual({ kind: 'complete', memberId: 'ann' })
    expect(wallTapHint({ kind: 'ignore', reason: 'not-due' })).toBeUndefined()
  })
})
