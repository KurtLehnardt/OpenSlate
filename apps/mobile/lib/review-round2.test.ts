/**
 * Review fixes, round 2 (PR #262): each case is a behaviour the critic showed
 * going wrong, driven through the real repos and the same pure functions the
 * screens call.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from './db/migrations'
import { openNodeDriver } from './db/testing/node-driver'
import { createRepos } from './db/repos/index'
import type { Repos } from './db/repos/types'
import { buildBoard } from './task-board'
import { withTodayState } from './task-progress'
import { dueLabel } from './task-schedule'
import { DEFAULT_SCHEDULE_FORM, scheduleFields, scheduleFormFrom } from './task-form-schedule'
import { buildTaskPatch } from '../hooks/mutations/taskPatch'
import { canMarkDoneForAnyone, completeTaskFor, markDoneForLabel, markDoneTargets, memberDueToday, type CompleteForDeps } from './mark-done-for'
import { buildNotificationPlan } from './notifications/build-plan'
import { householdDayWindow } from './taskDay'
import type { NotificationPrefsRecord } from './db/rows'

vi.mock('react-native-get-random-values', () => ({}))

const TZ = 'America/New_York'
const TODAY = '2026-12-20'
const NOW = new Date('2026-12-20T15:00:00.000Z')

let db: ReturnType<typeof openNodeDriver>
let repos: Repos

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', '${TZ}');
    INSERT INTO members (id, household_id, name, color, sort_order, role) VALUES
      ('ann', 'h1', 'Ann', '#f00', 0, 'child'), ('bo', 'h1', 'Bo', '#0f0', 1, 'child'), ('pa', 'h1', 'Pa', '#00f', 2, 'admin');`)
  repos = createRepos(db)
})
afterEach(() => {
  vi.useRealTimers()
  db.close()
})

const members = [
  { id: 'ann', name: 'Ann', color: '#f00', deleted_at: null },
  { id: 'bo', name: 'Bo', color: '#0f0', deleted_at: null },
  { id: 'pa', name: 'Pa', color: '#00f', deleted_at: null },
]
const ids = members.map((m) => m.id)

describe('switching a task to "After done" with no date (finding 1)', () => {
  for (const withHistory of [true, false]) {
    it(`is due today, not overdue since the day it was created (${withHistory ? 'with' : 'without'} old history)`, async () => {
      const t = await repos.tasks.create({ household_id: 'h1', title: 'Water plants', memberIds: ['ann'], created_at: '2026-06-01T15:00:00.000Z' } as never)
      if (withHistory) await repos.tasks.complete(t.id, 'ann', { completedAt: '2026-11-15T15:00:00.000Z' })
      const stored = { recurrence: t.recurrence, time_block: t.time_block, due_date: t.due_date, due_time: t.due_time, end_date: t.end_date, repeat_mode: t.repeat_mode, repeat_every_days: t.repeat_every_days }
      const form = { ...scheduleFormFrom(stored), repeat: 'after' as const, everyDays: 3 }
      const { recurrence, ...schedule } = scheduleFields(form, stored, TODAY)
      const saved = await repos.tasks.update(t.id, buildTaskPatch({ title: t.title, recurrence: recurrence ?? undefined, schedule }))
      expect(saved).toMatchObject({ due_date: TODAY, repeat_mode: 'completion', repeat_every_days: 3 })

      const rows = withTodayState(await repos.tasks.listWithCompletions('h1'), TZ, NOW)
      const [entry] = buildBoard(rows, { scope: 'all', block: 'morning', today: TODAY, tz: TZ, now: NOW, viewerId: 'ann', activeMemberIds: ids })
      expect(entry.board.day).toMatchObject({ dueToday: true, dueDay: TODAY })
      expect(entry.board.overdue).toBe(false)
      expect(dueLabel(rows[0], entry.board.day, TODAY, (s) => s, entry.board.overdue) ?? '').not.toMatch(/Overdue/)
    })
  }

  it('an after-done task that is already after-done keeps its stored date when saved again', () => {
    const stored = { ...scheduleFields({ ...DEFAULT_SCHEDULE_FORM, repeat: 'after', everyDays: 3 }, null, '2026-12-01'), due_date: null }
    expect(scheduleFields(scheduleFormFrom(stored), stored, TODAY).due_date).toBeNull()
  })
})

describe('"Mark done for…" only credits members the task is due for today (finding 2)', () => {
  const ctx = { today: TODAY, tz: TZ }
  const rowFor = async (id: string) => {
    const rows = withTodayState(await repos.tasks.listWithCompletions('h1'), TZ, NOW)
    return rows.find((r) => r.id === id)!
  }

  it('a shared one-off Ann finished yesterday is closed for her and still open for Bo', async () => {
    const t = await repos.tasks.create({ household_id: 'h1', title: 'SharedOnce', memberIds: ['ann', 'bo'], due_date: '2026-12-18', star_value: 3 })
    await repos.tasks.complete(t.id, 'ann', { completedAt: '2026-12-19T15:00:00.000Z' })
    const targets = markDoneTargets(await rowFor(t.id), members, 'pa', ctx)
    expect(targets.map((x) => [x.id, x.due, x.notDueText])).toEqual([['ann', false, 'Done'], ['bo', true, null]])
    expect(markDoneForLabel(targets[0])).toBe('Ann, not due today')
    expect(canMarkDoneForAnyone(targets)).toBe(true)
    expect(canMarkDoneForAnyone(targets.filter((x) => x.id === 'ann'))).toBe(false)
  })

  it('an after-done chore is closed for the member it is not due for, with its next day', async () => {
    const t = await repos.tasks.create({ household_id: 'h1', title: 'Every3', memberIds: ['ann', 'bo'], repeat_mode: 'completion', repeat_every_days: 3 })
    await repos.tasks.complete(t.id, 'ann', { completedAt: '2026-12-19T15:00:00.000Z' })
    await repos.tasks.complete(t.id, 'bo', { completedAt: '2026-12-16T15:00:00.000Z' })
    const targets = markDoneTargets(await rowFor(t.id), members, 'pa', ctx)
    expect(targets.map((x) => [x.id, x.due, x.notDueText])).toEqual([['ann', false, 'Next: Dec 22'], ['bo', true, null]])
  })

  it('the repo path refuses to credit Ann again, so no second set of stars, and still credits Bo', async () => {
    const t = await repos.tasks.create({ household_id: 'h1', title: 'SharedOnce', memberIds: ['ann', 'bo'], due_date: '2026-12-18', star_value: 3 })
    await repos.tasks.complete(t.id, 'ann', { completedAt: '2026-12-19T15:00:00.000Z' })
    const deps: CompleteForDeps<unknown> = {
      actorId: 'pa',
      actorIsStored: true,
      activeMemberIds: ids,
      dayStartIso: householdDayWindow(TZ, NOW).startIso,
      requireAdmin: async () => true,
      alreadyDone: async (taskId, memberId, sinceIso) =>
        (await repos.taskCompletions.listForMember(memberId, { sinceIso })).some((c) => c.task_id === taskId),
      dueFor: (taskId, memberId) => memberDueToday(repos, taskId, memberId, ids, ctx),
      complete: (taskId, memberId, opts) => repos.tasks.complete(taskId, memberId, opts),
    }
    await expect(completeTaskFor(t, 'ann', deps)).rejects.toThrow(/not due/)
    expect((await repos.balances.forMember('ann')).balance).toBe(3)
    expect(await completeTaskFor(t, 'bo', deps)).toMatchObject({ member_id: 'bo', stars_earned: 3 })
  })
})

describe('the digest (findings 3 and 4)', () => {
  const prefs = { task_digest: true, event_reminders: false, task_digest_time: '08:00' } as unknown as NotificationPrefsRecord
  const digestAt = new Date('2026-12-20T11:00:00.000Z') // 06:00 in New York, before the 08:00 digest
  const digestText = async (activeMemberIds?: string[]) => {
    const tasks = await repos.tasks.listWithCompletions('h1')
    return buildNotificationPlan({ eventRows: [], tasks, prefs, household: { timezone: TZ }, now: digestAt, activeMemberIds })
      .filter((p) => p.data.day === TODAY) // today's digest only; later days are other digests
      .map((p) => `${p.title} ${p.body}`)
      .join('\n')
  }

  it('a removed member does not keep a shared one-off in the digest forever', async () => {
    const t = await repos.tasks.create({ household_id: 'h1', title: 'SharedOnce', memberIds: ['ann', 'bo'], due_date: '2026-12-18' })
    await repos.tasks.complete(t.id, 'ann', { completedAt: '2026-12-18T15:00:00.000Z' })
    // Bo still owes it, so it is listed.
    expect(await digestText(ids)).toContain('SharedOnce')
    // Bo is removed: Ann finished it, nobody active owes it.
    await db.exec(`UPDATE members SET deleted_at = '2026-12-19T00:00:00.000Z' WHERE id = 'bo'`)
    expect(await digestText(['ann', 'pa'])).not.toContain('SharedOnce')
  })

  it("one member's skip of an unassigned chore does not drop it from the digest", async () => {
    const t = await repos.tasks.create({ household_id: 'h1', title: 'Sweep', recurrence: 'daily' })
    await repos.tasks.skip(t.id, 'ann', { skippedAt: '2026-12-20T10:30:00.000Z', onceSinceIso: '2026-12-20T05:00:00.000Z' })
    expect(await digestText(ids)).toContain('Sweep')
    // Someone completing it does handle it for everybody.
    await repos.tasks.complete(t.id, 'bo', { completedAt: '2026-12-20T10:45:00.000Z' })
    expect(await digestText(ids)).not.toContain('Sweep')
  })

  it("a single assignee's skip does drop their chore for the day", async () => {
    const t = await repos.tasks.create({ household_id: 'h1', title: 'Feed fish', recurrence: 'daily', memberIds: ['ann'] })
    expect(await digestText(ids)).toContain('Feed fish')
    await repos.tasks.skip(t.id, 'ann', { skippedAt: '2026-12-20T10:30:00.000Z', onceSinceIso: '2026-12-20T05:00:00.000Z' })
    expect(await digestText(ids)).not.toContain('Feed fish')
  })

  it('a shared chore stays in the digest until every member has handled it', async () => {
    const t = await repos.tasks.create({ household_id: 'h1', title: 'Tidy', recurrence: 'daily', memberIds: ['ann', 'bo'] })
    await repos.tasks.complete(t.id, 'ann', { completedAt: '2026-12-20T10:30:00.000Z' })
    expect(await digestText(ids)).toContain('Tidy')
    await repos.tasks.complete(t.id, 'bo', { completedAt: '2026-12-20T10:40:00.000Z' })
    expect(await digestText(ids)).not.toContain('Tidy')
  })
})
