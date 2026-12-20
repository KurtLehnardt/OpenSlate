/**
 * Regression tests for the review findings B1 and B2 (PR #262): what counts as
 * "done" for a one-off chore and for repeat after completion is the history
 * since the schedule started (tasks.schedule_from), and per member for a
 * shared task.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../migrations'
import { openNodeDriver } from '../testing/node-driver'
import { buildBoard, type BoardInput } from '../../task-board'
import { createRepos } from './index'
import type { Repos } from './types'

vi.mock('react-native-get-random-values', () => ({}))

const TZ = 'America/New_York'
let db: ReturnType<typeof openNodeDriver>
let repos: Repos

beforeEach(async () => {
  // Only Date is faked: schedule_from is the clock's now, so the dates below are stable.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-19T12:00:00.000Z') })
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`
    INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', '${TZ}');
    INSERT INTO members (id, household_id, name, color, sort_order) VALUES ('ann', 'h1', 'Ann', '#f00', 0);
    INSERT INTO members (id, household_id, name, color, sort_order) VALUES ('bo', 'h1', 'Bo', '#0f0', 1);
  `)
  repos = createRepos(db)
})
afterEach(() => {
  vi.useRealTimers()
  db.close()
})

const OLD = '2026-11-15T15:00:00.000Z'
const input = (today: string, over: Partial<BoardInput> = {}): BoardInput => ({
  scope: 'now',
  block: 'morning',
  today,
  tz: TZ,
  now: new Date(`${today}T15:00:00.000Z`),
  viewerId: 'ann',
  activeMemberIds: ['ann', 'bo'],
  ...over,
})

async function board(taskId: string, today: string, over: Partial<BoardInput> = {}) {
  const rows = await repos.tasks.listWithCompletions('h1')
  const row = rows.find((r) => r.id === taskId)!
  return buildBoard([row], input(today, { scope: 'all', ...over }))[0].board
}

describe('B1: history before the schedule started does not count', () => {
  it('a legacy task with old history that gets a future date is due on that day', async () => {
    const t = await repos.tasks.create({ household_id: 'h1', title: 'Gutters' })
    await repos.tasks.complete(t.id, 'ann', { completedAt: OLD })
    const u = (await repos.tasks.update(t.id, { due_date: '2026-12-26' }))!
    expect(u.schedule_from).not.toBeNull()
    const before = await board(t.id, '2026-12-20')
    expect(before.day).toMatchObject({ dueToday: false, nextDay: '2026-12-26', ended: false })
    const onDay = await board(t.id, '2026-12-26')
    expect(onDay.day).toMatchObject({ dueToday: true, dueDay: '2026-12-26', ended: false })
    // ... and it shows in "Now" (the bug made it vanish).
    const rows = await repos.tasks.listWithCompletions('h1')
    expect(buildBoard(rows, input('2026-12-26')).map((e) => e.id)).toEqual([t.id])
  })

  it('re-dating a one-off that was done starts it again', async () => {
    const t = await repos.tasks.create({ household_id: 'h1', title: 'Taxes', due_date: '2026-12-10' })
    await repos.tasks.complete(t.id, 'ann', { completedAt: '2026-12-10T15:00:00.000Z' })
    expect((await board(t.id, '2026-12-12')).day.ended).toBe(true)
    await repos.tasks.update(t.id, { due_date: '2026-12-28' })
    expect((await board(t.id, '2026-12-12')).day).toMatchObject({ ended: false, nextDay: '2026-12-28' })
    expect((await board(t.id, '2026-12-28')).day).toMatchObject({ dueToday: true, ended: false })
    // Doing it after the new date counts.
    await repos.tasks.complete(t.id, 'ann', { completedAt: '2026-12-28T15:00:00.000Z' })
    expect((await board(t.id, '2026-12-29')).day.ended).toBe(true)
  })

  it('switching to "every N days after done" measures from the switch, not from old history', async () => {
    const t = await repos.tasks.create({ household_id: 'h1', title: 'Water plants' })
    await repos.tasks.complete(t.id, 'ann', { completedAt: OLD })
    await repos.tasks.update(t.id, { repeat_mode: 'completion', repeat_every_days: 3, due_date: '2026-12-20' })
    const info = (await board(t.id, '2026-12-20')).day
    expect(info).toMatchObject({ kind: 'completion', dueToday: true, dueDay: '2026-12-20' })
    // Not "Overdue since" a day in November.
    expect(info.dueDay).not.toBe('2026-11-18')
    await repos.tasks.complete(t.id, 'ann', { completedAt: '2026-12-20T15:00:00.000Z' })
    expect((await board(t.id, '2026-12-21')).day).toMatchObject({ dueToday: false, nextDay: '2026-12-23' })
  })

  it('only a changed date, repeat or type starts a new schedule', async () => {
    const t = await repos.tasks.create({ household_id: 'h1', title: 'Dishes', recurrence: 'daily' })
    expect(t.schedule_from).toBeNull()
    expect((await repos.tasks.update(t.id, { title: 'Dishes!', star_value: 2 }))!.schedule_from).toBeNull()
    // 'none' and NULL both mean no repeat; the same value again is no change.
    const n = await repos.tasks.create({ household_id: 'h1', title: 'Once', recurrence: 'none' })
    expect((await repos.tasks.update(n.id, { recurrence: null, due_date: null }))!.schedule_from).toBeNull()
    // A routine moving to another block stays a routine.
    const r = await repos.tasks.create({ household_id: 'h1', title: 'Teeth', time_block: 'morning', recurrence: 'daily' })
    expect((await repos.tasks.update(r.id, { time_block: 'evening' }))!.schedule_from).toBeNull()
    expect((await repos.tasks.update(r.id, { time_block: null }))!.schedule_from).not.toBeNull()
    expect((await repos.tasks.update(t.id, { recurrence: 'weekly' }))!.schedule_from).not.toBeNull()
  })

  it('lastDoneAt ignores skips and rows before schedule_from, and lists each member', async () => {
    const t = await repos.tasks.create({ household_id: 'h1', title: 'Shared', memberIds: ['ann', 'bo'], schedule_from: '2026-12-01T00:00:00.000Z' })
    await repos.tasks.complete(t.id, 'ann', { completedAt: OLD })
    await repos.tasks.complete(t.id, 'bo', { completedAt: '2026-12-05T15:00:00.000Z' })
    await repos.tasks.skip(t.id, 'ann', { onceSinceIso: '2026-12-06T00:00:00.000Z', skippedAt: '2026-12-06T15:00:00.000Z' })
    const [row] = await repos.tasks.listWithCompletions('h1')
    expect(row.lastDoneBy).toEqual({ bo: '2026-12-05T15:00:00.000Z' })
    expect(row.lastDoneAt).toBe('2026-12-05T15:00:00.000Z')
  })
})

describe('L10: the last done comes from the repo, not from a page of history', () => {
  it('lastDoneBy(id) sees past 20 newer skips and ignores rows before schedule_from', async () => {
    const t = await repos.tasks.create({ household_id: 'h1', title: 'Long history', memberIds: ['ann', 'bo'] })
    await repos.tasks.complete(t.id, 'bo', { completedAt: '2026-10-01T15:00:00.000Z' })
    for (let d = 1; d <= 30; d++) {
      const day = String(d).padStart(2, '0')
      await repos.tasks.skip(t.id, 'ann', { onceSinceIso: `2026-11-${day}T00:00:00.000Z`, skippedAt: `2026-11-${day}T15:00:00.000Z` })
    }
    expect(await repos.tasks.lastDoneBy(t.id)).toEqual({ bo: '2026-10-01T15:00:00.000Z' })
    await repos.tasks.update(t.id, { due_date: '2026-12-30' })
    expect(await repos.tasks.lastDoneBy(t.id)).toEqual({})
    expect(await repos.tasks.lastDoneBy('nope')).toEqual({})
  })
})

describe('B2: shared one-off and after-completion chores are done per member', () => {
  it('a shared one-off done by Ann yesterday is still due for Bo, and for a parent', async () => {
    const t = await repos.tasks.create({ household_id: 'h1', title: 'Clean room', memberIds: ['ann', 'bo'], due_date: '2026-12-18' })
    await repos.tasks.complete(t.id, 'ann', { completedAt: '2026-12-19T15:00:00.000Z' })
    const day = (viewerId: string | null) => board(t.id, '2026-12-20', { viewerId }).then((b) => b.day)
    expect(await day('ann')).toMatchObject({ ended: true, dueToday: false })
    expect(await day('bo')).toMatchObject({ ended: false, dueToday: true, dueDay: '2026-12-18' })
    // A non-member sees it done only when every member is.
    expect(await day(null)).toMatchObject({ ended: false, dueToday: true })
    await repos.tasks.complete(t.id, 'bo', { completedAt: '2026-12-19T16:00:00.000Z' })
    expect(await day(null)).toMatchObject({ ended: true, dueToday: false })
    expect(await day('bo')).toMatchObject({ ended: true })
  })

  it('a shared after-completion chore counts from each member own last done', async () => {
    const t = await repos.tasks.create({
      household_id: 'h1',
      title: 'Trash',
      memberIds: ['ann', 'bo'],
      due_date: '2026-12-01',
      repeat_mode: 'completion',
      repeat_every_days: 3,
    })
    await repos.tasks.complete(t.id, 'ann', { completedAt: '2026-12-19T15:00:00.000Z' })
    const day = (viewerId: string | null) => board(t.id, '2026-12-20', { viewerId }).then((b) => b.day)
    // Ann did it yesterday: next on 12-22. Bo never did: due since the anchor.
    expect(await day('ann')).toMatchObject({ dueToday: false, nextDay: '2026-12-22' })
    expect(await day('bo')).toMatchObject({ dueToday: true, dueDay: '2026-12-01' })
    expect((await board(t.id, '2026-12-20', { viewerId: 'bo' })).overdue).toBe(true)
    // A parent: not done until both are.
    expect(await day(null)).toMatchObject({ dueToday: true })
  })
})
