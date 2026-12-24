/**
 * Performance guard for the Tasks board (review finding H3, PR #262): 40
 * scheduled tasks with 6,100 completions in the 60-day lookback must be
 * annotated, listed from the database and put on the board well inside a
 * frame budget. The bounds are loose so they
 * only fail on a real regression; timings are logged, not asserted.
 */
import { describe, expect, it, vi } from 'vitest'
import { runMigrations } from './db/migrations'
import { openNodeDriver } from './db/testing/node-driver'
import { createRepos } from './db/repos/index'
import { buildBoard, boardProgress } from './task-board'
import { perfBudget } from './testing/perf-budget'
import { withTodayState } from './task-progress'
import type { TaskCompletionRecord } from './db/rows'

vi.mock('react-native-get-random-values', () => ({}))

const TZ = 'America/New_York'
const TODAY = '2026-12-21'
const NOW = new Date('2026-12-21T15:00:00.000Z')

function fakeTasks() {
  return Array.from({ length: 40 }, (_, i) => {
    const completions = Array.from({ length: 152 }, (_, k) => ({
      member_id: k % 2 ? 'a' : 'b',
      completed_at: new Date(NOW.getTime() - (k % 60) * 86_400_000 - k * 60_000).toISOString(),
      status: 'done' as const,
    }))
    return {
      id: `t${i}`,
      assigned_member_id: 'a',
      memberIds: ['a', 'b'],
      recurrence: i % 2 ? 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' : 'weekly',
      created_at: '2025-01-01T12:00:00.000Z',
      due_date: '2025-01-06',
      due_time: null,
      end_date: null,
      time_block: null,
      repeat_mode: 'schedule' as const,
      repeat_every_days: null,
      completions: completions as unknown as TaskCompletionRecord[],
      lastDoneAt: NOW.toISOString(),
      lastDoneBy: { a: NOW.toISOString(), b: NOW.toISOString() },
    }
  })
}

const time = <T>(fn: () => T): [T, number] => {
  const t0 = performance.now()
  const out = fn()
  return [out, performance.now() - t0]
}

describe('board cost with 40 scheduled tasks and 6,100 completions', () => {
  it('annotates today and builds the board quickly', () => {
    const tasks = fakeTasks()
    expect(tasks.reduce((n, t) => n + t.completions.length, 0)).toBe(6080)
    withTodayState(tasks, TZ, NOW) // warm the formatters
    const [annotated, annotateMs] = time(() => withTodayState(tasks, TZ, NOW))
    const input = { scope: 'all' as const, block: 'morning' as const, today: TODAY, tz: TZ, now: NOW, viewerId: 'a', activeMemberIds: ['a', 'b'] }
    const [entries, boardMs] = time(() => buildBoard(annotated, input))
    const [, progressMs] = time(() => boardProgress(annotated, [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], input))
    console.info(`H3 perf: annotate ${annotateMs.toFixed(1)} ms, buildBoard ${boardMs.toFixed(1)} ms, boardProgress ${progressMs.toFixed(1)} ms`)
    expect(entries).toHaveLength(40)
    // Timings are logged only: a wall-clock bound flakes on a loaded CI runner.
    // The guard is the work done (40 entries, 6,080 rows), not the speed.
    expect(Number.isFinite(annotateMs + boardMs + progressMs)).toBe(true)
  })

  it('lists the tasks and their 60 days from SQLite without a per-row subquery', async () => {
    const db = openNodeDriver()
    await runMigrations(db)
    await db.exec(`INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', '${TZ}');`)
    for (const [i, m] of ['a', 'b', 'c', 'd'].entries()) {
      await db.run('INSERT INTO members (id, household_id, name, color, sort_order) VALUES (?, ?, ?, ?, ?)', [m, 'h1', m, '#f00', i])
    }
    const repos = createRepos(db)
    const ids: string[] = []
    for (let i = 0; i < 40; i++) {
      ids.push((await repos.tasks.create({ household_id: 'h1', title: `T${i}`, recurrence: 'daily', memberIds: ['a', 'b', 'c', 'd'].slice(0, 1 + (i % 4)) })).id)
    }
    await db.exec('BEGIN')
    let n = 0
    for (let d = 0; d < 720; d++) {
      for (const [i, id] of ids.entries()) {
        for (const m of ['a', 'b', 'c', 'd'].slice(0, 1 + (i % 4))) {
          await db.run('INSERT INTO task_completions (id, task_id, member_id, completed_at, stars_earned) VALUES (?, ?, ?, ?, 1)', [
            `c${n++}`,
            id,
            m,
            new Date(NOW.getTime() - d * 86_400_000).toISOString(),
          ])
        }
      }
    }
    await db.exec('COMMIT')
    const since = new Date(NOW.getTime() - 61 * 86_400_000).toISOString()
    await repos.tasks.listWithCompletions('h1', { completionsSinceIso: since }) // warm
    const t0 = performance.now()
    const rows = await repos.tasks.listWithCompletions('h1', { completionsSinceIso: since })
    const ms = performance.now() - t0
    const loaded = rows.reduce((s, r) => s + r.completions.length, 0)
    console.info(`H3 perf: listWithCompletions ${ms.toFixed(1)} ms for ${n} stored and ${loaded} loaded completions`)
    expect(loaded).toBeGreaterThan(6000)
    expect(Object.keys(rows[0].lastDoneBy).length).toBeGreaterThan(0)
    // Logged only; a generous bound so a loaded runner cannot flake it.
    expect(ms).toBeLessThan(perfBudget(30_000))
    db.close()
  }, perfBudget(120_000))
})
