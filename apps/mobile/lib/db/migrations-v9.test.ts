/**
 * Schema v9 (task scheduling: tasks.time_block, due_date, due_time, end_date,
 * repeat_mode, repeat_every_days, schedule_from, and task_completions.status):
 * above all, the upgrade of existing databases. Real iPads hold v8 data (and
 * possibly v1-v7 data, on a device that skipped updates), so each upgrade starts from the
 * SHIPPED schema of that version (testing/vN-schema.json), not from the
 * current code's steps. Everything runs real SQL on node:sqlite with the
 * device's pragmas.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Driver } from './driver'
import { MIGRATIONS, SCHEMA_VERSION, runMigrations, type Migration } from './migrations'
import { openNodeDriver } from './testing/node-driver'
import {
  V8_SCHEMA,
  V9_SCHEMA,
  buildShippedV1,
  buildShippedV2,
  buildShippedV3,
  buildShippedV4,
  buildShippedV5,
  buildShippedV6,
  buildShippedV7,
  buildShippedV8,
  schemaObjects,
  sha256,
} from './testing/v1-fixture'

// lib/utils imports the React Native polyfill (Flow source); Node has crypto already.
vi.mock('react-native-get-random-values', () => ({}))

const UP_TO_V8 = MIGRATIONS.filter((m) => m.v <= 8)
// Pinned to the steps this file tests: later steps have their own files.
const UP_TO_V9 = MIGRATIONS.filter((m) => m.v <= 9)
const V9_STEP = MIGRATIONS.find((m) => m.v === 9)!

/** Every table with an id column that existed at v8 (v8 added ics_subscriptions; its feed cache has no id and no change log). */
const V8_TABLES = [
  'households',
  'members',
  'tasks',
  'task_completions',
  'lists',
  'list_items',
  'recipes',
  'meals',
  'events',
  'rewards',
  'reward_redemptions',
  'pantry_items',
  'event_members',
  'task_members',
  'albums',
  'media',
  'notification_prefs',
  'ics_subscriptions',
] as const

const OLD = '2000-01-01T00:00:00.000Z'

type TestDb = ReturnType<typeof openNodeDriver>
const open: TestDb[] = []
function track(d: TestDb): TestDb {
  open.push(d)
  return d
}
function untrack(d: TestDb): void {
  d.close()
  open.splice(open.indexOf(d), 1)
}
afterEach(() => {
  for (const d of open.splice(0)) d.close()
})

const userVersion = async (d: Driver) => (await d.get<{ user_version: number }>('PRAGMA user_version'))!.user_version
const changeLog = (d: Driver) => d.all<Record<string, unknown>>('SELECT * FROM change_log ORDER BY seq')
const columns = async (d: Driver, table: string) =>
  (await d.all<{ name: string }>(`PRAGMA table_info("${table}")`)).map((c) => c.name)
const tableExists = async (d: Driver, name: string) =>
  !!(await d.get(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`, [name]))
async function tablesOf(d: Driver): Promise<string[]> {
  const out: string[] = []
  for (const t of V8_TABLES) if (await tableExists(d, t)) out.push(t)
  return out
}

async function snapshot(d: Driver, tables: readonly string[]): Promise<Record<string, Record<string, unknown>[]>> {
  const out: Record<string, Record<string, unknown>[]> = {}
  for (const t of tables) out[t] = await d.all(`SELECT * FROM "${t}" ORDER BY id`)
  out.kv = await d.all('SELECT key, value FROM kv ORDER BY key')
  return out
}

async function counts(d: Driver, tables: readonly string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  for (const t of [...tables, 'kv', 'change_log']) {
    out[t] = (await d.get<{ n: number }>(`SELECT count(*) AS n FROM "${t}"`))!.n
  }
  return out
}

async function schemaByName(d: Driver) {
  return d.all<{ type: string; name: string; tbl_name: string; sql: string | null }>(
    `SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name`
  )
}

/** A realistic household in plain SQL every version since v1 accepts, with completions. */
async function seedCommon(d: Driver): Promise<void> {
  await d.exec(`
    INSERT INTO households (id, name, timezone, settings) VALUES ('h1', 'Home "quoted" é', 'Pacific/Auckland', '{"week_start":1}');
    INSERT INTO members (id, household_id, name, role, color, sort_order) VALUES
      ('m1', 'h1', 'Mom', 'admin', '#f00', 0), ('m2', 'h1', 'Bo', 'child', '#0f0', 1);
    INSERT INTO members (id, household_id, name, role, color, sort_order, deleted_at) VALUES
      ('m3', 'h1', 'Old', 'member', '#00f', 2, '2026-11-01T00:00:00.000Z');
    INSERT INTO events (id, household_id, member_id, title, start_time) VALUES ('e1', 'h1', 'm2', 'Soccer', '2026-12-01T17:00:00');
    INSERT INTO tasks (id, household_id, assigned_member_id, title, star_value) VALUES
      ('t1', 'h1', 'm2', 'Dishes', 3), ('t2', 'h1', NULL, 'Trash', 1);
    INSERT INTO task_completions (id, task_id, member_id, completed_at, stars_earned) VALUES
      ('c1', 't1', 'm2', '2026-12-01T08:00:00.000Z', 3),
      ('c2', 't1', 'm1', '2026-12-02T08:00:00.000Z', 3),
      ('c3', 't2', 'm3', '2026-10-02T08:00:00.000Z', 1),
      ('c4', NULL, 'm2', '2026-09-02T08:00:00.000Z', 2);
    INSERT INTO lists (id, household_id, name, is_default) VALUES ('l1', 'h1', 'Groceries', 1);
    INSERT INTO list_items (id, list_id, text, checked) VALUES ('li1', 'l1', 'Milk', 1);
    INSERT INTO recipes (id, household_id, title, tags) VALUES ('r1', 'h1', 'Chili', '["dinner"]');
    INSERT INTO meals (id, household_id, date, meal_type, title, recipe_id) VALUES ('ml1', 'h1', '2026-12-06', 'dinner', 'Chili', 'r1');
    INSERT INTO rewards (id, household_id, title, star_cost) VALUES ('rw1', 'h1', 'Ice cream', 5);
    INSERT INTO reward_redemptions (id, reward_id, member_id, stars_spent, status, approved_by) VALUES
      ('rd1', 'rw1', 'm2', 5, 'approved', 'm1');
    INSERT INTO notification_prefs (id, event_reminder_minutes) VALUES ('device', 30);
    INSERT INTO kv (key, value) VALUES ('onboarding_complete', '1'), ('current_member_id', 'm1');
  `)
}

/** A database at exactly the shipped v8 schema, populated like a real device. */
async function v8Database(location?: string): Promise<TestDb> {
  const d = track(openNodeDriver(location))
  await buildShippedV8(d)
  expect(await userVersion(d)).toBe(8)
  expect(await columns(d, 'tasks')).not.toContain('due_date')
  expect(await columns(d, 'task_completions')).not.toContain('status')
  await seedCommon(d)
  await d.exec(`
    UPDATE recipes SET source_url = 'https://chili.example.com/' WHERE id = 'r1';
    UPDATE task_completions SET completed_by = 'm1' WHERE id = 'c1';
    UPDATE tasks SET recurrence = 'weekly', category = 'Morning Routine' WHERE id = 't1';
    INSERT INTO pantry_items (id, household_id, name, name_key) VALUES ('p1', 'h1', 'Rice', 'rice');
    INSERT INTO event_members (id, event_id, member_id) VALUES ('j1', 'e1', 'm2');
    INSERT INTO task_members (id, task_id, member_id) VALUES ('j2', 't1', 'm2');
    INSERT INTO albums (id, household_id, title) VALUES ('a1', 'h1', 'Summer');
    INSERT INTO media (id, household_id, album_id, file_name, caption) VALUES ('x1', 'h1', 'a1', 'x1.jpg', 'Beach');
    INSERT INTO ics_subscriptions (id, household_id, url, name, color) VALUES ('s1', 'h1', 'https://cal.example.com/feed.ics', 'School', '#336699');
    INSERT INTO ics_feed_cache (subscription_id, last_error) VALUES ('s1', 'offline');
  `)
  for (const t of V8_TABLES) await d.run(`UPDATE "${t}" SET updated_at = ?`, [OLD])
  await d.run(`DELETE FROM change_log WHERE seq % 3 = 0`)
  return d
}

const freshV9 = async () => {
  const d = track(openNodeDriver())
  await runMigrations(d, UP_TO_V9)
  return d
}

const NEW_TASK_COLUMNS = ['time_block', 'due_date', 'due_time', 'end_date', 'repeat_mode', 'repeat_every_days', 'schedule_from'] as const

/** Rows without the v9 columns, to compare with the pre-upgrade snapshot. */
const withoutV8 = (rows: Record<string, unknown>[]) =>
  rows.map((r) => {
    const out = { ...r }
    for (const c of [...NEW_TASK_COLUMNS, 'status']) delete out[c]
    return out
  })

async function expectHealthyV9(d: Driver): Promise<void> {
  expect(await userVersion(d)).toBe(9)
  expect(await d.all('PRAGMA foreign_key_check')).toEqual([])
  expect(await d.get('PRAGMA integrity_check')).toEqual({ integrity_check: 'ok' })
  expect(await d.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 })
}

/** Every pre-v8 task reads as a dateless chore with a schedule repeat, every completion as done. */
async function expectDefaults(d: Driver): Promise<void> {
  const tasks = await d.all<Record<string, unknown>>(`SELECT id, ${NEW_TASK_COLUMNS.join(', ')} FROM tasks`)
  expect(tasks.length).toBeGreaterThan(0)
  for (const t of tasks) {
    expect(t, String(t.id)).toEqual({
      id: t.id,
      time_block: null,
      due_date: null,
      due_time: null,
      end_date: null,
      repeat_mode: 'schedule',
      repeat_every_days: null,
      schedule_from: null,
    })
  }
  const statuses = await d.all<{ status: string }>(`SELECT DISTINCT status FROM task_completions`)
  expect(statuses).toEqual([{ status: 'done' }])
}

// ---------------------------------------------------------------------------
// golden schemas
// ---------------------------------------------------------------------------

describe('v9 golden schema', () => {
  const strip = (objs: { type: string; name: string; tbl_name: string; sha256: string | null }[]) =>
    objs.map(({ type, name, tbl_name, sha256: h }) => ({ type, name, tbl_name, sha256: h }))

  it('the fixture is self-consistent (each sha256 matches its SQL)', () => {
    expect(V9_SCHEMA.userVersion).toBe(9)
    for (const o of V9_SCHEMA.objects) expect(o.sha256, o.name).toBe(o.sql === null ? null : sha256(o.sql))
  })

  it("the current code's steps up to v7 still produce exactly the shipped v8 sqlite_master", async () => {
    const d = track(openNodeDriver())
    expect(await runMigrations(d, UP_TO_V8)).toBe(8)
    expect(strip(await schemaObjects(d))).toEqual(strip(V8_SCHEMA.objects))
  })

  it('a fresh install produces exactly the v9 golden sqlite_master', async () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(8)
    expect(V9_STEP.name).toBe('task_scheduling')
    expect(V9_STEP.fkOff).toBeUndefined()
    const d = await freshV9()
    expect(strip(await schemaObjects(d))).toEqual(strip(V9_SCHEMA.objects))
  })

  it('v9 changes only tasks, task_completions and their update triggers, and adds nothing else', () => {
    const byName = (f: typeof V8_SCHEMA) => new Map(f.objects.map((o) => [`${o.type}:${o.name}`, o.sha256]))
    const v8 = byName(V8_SCHEMA)
    const v9 = byName(V9_SCHEMA)
    expect([...v9.keys()].filter((k) => !v8.has(k))).toEqual([])
    expect([...v8.keys()].filter((k) => !v9.has(k))).toEqual([])
    const changed = [...v8.keys()].filter((k) => v9.get(k) !== v8.get(k)).sort()
    expect(changed).toEqual(['table:task_completions', 'table:tasks', 'trigger:task_completions_au', 'trigger:tasks_au'])
  })

  it('appends the seven task columns and the completion status with their defaults', async () => {
    const d = await freshV9()
    expect((await columns(d, 'tasks')).slice(-7)).toEqual([...NEW_TASK_COLUMNS])
    expect((await columns(d, 'task_completions')).slice(-1)).toEqual(['status'])
    const info = async (table: string, name: string) =>
      (await d.all<{ name: string; notnull: number; dflt_value: unknown }>(`PRAGMA table_info(${table})`)).find((c) => c.name === name)!
    for (const c of ['time_block', 'due_date', 'due_time', 'end_date', 'repeat_every_days', 'schedule_from']) {
      expect(await info('tasks', c), c).toMatchObject({ notnull: 0, dflt_value: null })
    }
    expect(await info('tasks', 'repeat_mode')).toMatchObject({ notnull: 1, dflt_value: "'schedule'" })
    expect(await info('task_completions', 'status')).toMatchObject({ notnull: 1, dflt_value: "'done'" })
  })
})

// ---------------------------------------------------------------------------
// upgrades from every shipped version
// ---------------------------------------------------------------------------

describe('upgrading a populated v8 database to v9', () => {
  it('keeps every row and count, back-fills only the defaults, logs nothing and touches no timestamp', async () => {
    const db = await v8Database()
    const before = await snapshot(db, V8_TABLES)
    const countsBefore = await counts(db, V8_TABLES)
    const logBefore = await changeLog(db)
    expect(logBefore.length).toBeGreaterThan(5)

    expect(await runMigrations(db, UP_TO_V9)).toBe(9)
    await expectHealthyV9(db)

    expect(await counts(db, V8_TABLES)).toEqual(countsBefore)
    const after = await snapshot(db, V8_TABLES)
    for (const t of [...V8_TABLES, 'kv'] as const) {
      expect(t === 'tasks' || t === 'task_completions' ? withoutV8(after[t]) : after[t], t).toEqual(before[t])
    }
    for (const t of V8_TABLES) for (const r of after[t]) expect(r.updated_at, t).toBe(OLD)
    await expectDefaults(db)
    // v7 data is untouched: completed_by, recurrence and the stars stay as they were.
    expect(await db.get(`SELECT completed_by, stars_earned, status FROM task_completions WHERE id = 'c1'`)).toEqual({
      completed_by: 'm1',
      stars_earned: 3,
      status: 'done',
    })
    expect(await db.get(`SELECT recurrence, category FROM tasks WHERE id = 't1'`)).toEqual({ recurrence: 'weekly', category: 'Morning Routine' })
    expect(await changeLog(db)).toEqual(logBefore)
  })

  it('keeps every star balance exactly', async () => {
    const db = await v8Database()
    const balances = `SELECT m.id, coalesce((SELECT sum(stars_earned) FROM task_completions c WHERE c.member_id = m.id), 0) AS earned
                        FROM members m ORDER BY m.id`
    const before = await db.all(balances)
    await runMigrations(db, UP_TO_V9)
    expect(await db.all(balances)).toEqual(before)
  })

  it('ends with exactly the schema of a fresh v9 install (every name and SQL, triggers included)', async () => {
    const db = await v8Database()
    await runMigrations(db, UP_TO_V9)
    expect(await schemaByName(db)).toEqual(await schemaByName(await freshV9()))
  })

  it('upgrades an on-disk v8 file across a close and reopen (as on the device)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'openslate-v8-'))
    try {
      const file = join(dir, 'openslate.db')
      const v7 = await v8Database(file)
      const before = await snapshot(v7, V8_TABLES)
      const countsBefore = await counts(v7, V8_TABLES)
      const logBefore = await changeLog(v7)
      untrack(v7)

      const reopened = track(openNodeDriver(file))
      expect(await userVersion(reopened)).toBe(8)
      expect(await runMigrations(reopened, UP_TO_V9)).toBe(9)
      untrack(reopened)

      const again = track(openNodeDriver(file))
      expect(await runMigrations(again, UP_TO_V9)).toBe(9) // idempotent
      await expectHealthyV9(again)
      expect(await counts(again, V8_TABLES)).toEqual(countsBefore)
      const after = await snapshot(again, V8_TABLES)
      expect(withoutV8(after.tasks)).toEqual(before.tasks)
      expect(withoutV8(after.task_completions)).toEqual(before.task_completions)
      await expectDefaults(again)
      expect(await changeLog(again)).toEqual(logBefore)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('upgrading older shipped databases straight to v9', () => {
  for (const [label, build] of [
    ['v1', buildShippedV1],
    ['v2', buildShippedV2],
    ['v3', buildShippedV3],
    ['v4', buildShippedV4],
    ['v5', buildShippedV5],
    ['v6', buildShippedV6],
    // v7 goes through v8 (calendar subscriptions) and then v9.
    ['v7', buildShippedV7],
  ] as const) {
    it(`a populated shipped ${label} database reaches v9 with every row kept and the defaults set`, async () => {
      const d = track(openNodeDriver())
      await build(d)
      await seedCommon(d)
      const tables = await tablesOf(d)
      const before = await snapshot(d, tables)
      const countsBefore = await counts(d, tables)
      const logBefore = await changeLog(d)

      expect(await runMigrations(d, UP_TO_V9)).toBe(9)
      await expectHealthyV9(d)
      // Later steps only add columns (meal_id v2, list_type v3, source_url v6, completed_by v7, the v8 tables, v9's).
      const strip = (rows: Record<string, unknown>[]) =>
        withoutV8(rows).map((r) => {
          const { meal_id: _m, list_type: _l, source_url: _s, completed_by: _c, ...rest } = r
          return rest
        })
      const after = await snapshot(d, tables)
      for (const t of [...tables, 'kv']) expect(strip(after[t]), t).toEqual(strip(before[t]))
      // v4 back-fills task_members / event_members from older databases; every other count is unchanged.
      const countsAfter = await counts(d, tables)
      for (const t of Object.keys(countsBefore)) expect(countsAfter[t], t).toBe(countsBefore[t])
      expect(await changeLog(d)).toEqual(logBefore)
      await expectDefaults(d)
      expect(await schemaByName(d)).toEqual(await schemaByName(await freshV9()))
    })
  }

  it('an empty v8 database (onboarding not finished) upgrades cleanly', async () => {
    const d = track(openNodeDriver())
    await buildShippedV8(d)
    expect(await runMigrations(d, UP_TO_V9)).toBe(9)
    await expectHealthyV9(d)
  })
})

// ---------------------------------------------------------------------------
// interrupted migration
// ---------------------------------------------------------------------------

describe('an interrupted v9 migration', () => {
  async function expectStillV8(db: Driver, before: unknown, logBefore: unknown[], schema: unknown) {
    expect(await userVersion(db)).toBe(8)
    expect(await columns(db, 'tasks')).not.toContain('due_date')
    expect(await columns(db, 'task_completions')).not.toContain('status')
    expect(await schemaByName(db)).toEqual(schema)
    expect(await snapshot(db, V8_TABLES)).toEqual(before)
    expect(await changeLog(db)).toEqual(logBefore)
    expect(await db.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 })
  }

  it('rolls back a crash after the triggers, then succeeds on the next launch', async () => {
    const db = await v8Database()
    const before = await snapshot(db, V8_TABLES)
    const logBefore = await changeLog(db)
    const schema = await schemaByName(db)
    const failing: Migration = {
      ...V9_STEP,
      run: async (t) => {
        await V9_STEP.run!(t)
        // Writes that would be logged, then the app dies.
        await t.run(`UPDATE tasks SET due_date = '2026-12-20' WHERE id = 't1'`)
        await t.run(`DELETE FROM task_completions WHERE id = 'c2'`)
        throw new Error('power cut')
      },
    }
    await expect(runMigrations(db, [...UP_TO_V8, failing])).rejects.toThrow('Migration v9 (task_scheduling) failed: power cut')
    await expectStillV8(db, before, logBefore, schema)

    expect(await runMigrations(db, UP_TO_V9)).toBe(9)
    await expectHealthyV9(db)
    expect(withoutV8((await snapshot(db, ['tasks'])).tasks)).toEqual(before.tasks)
    await expectDefaults(db)
    expect(await changeLog(db)).toEqual(logBefore)
  })

  it('rolls back a failure in the SQL after the first ALTER TABLE', async () => {
    const db = await v8Database()
    const before = await snapshot(db, V8_TABLES)
    const logBefore = await changeLog(db)
    const schema = await schemaByName(db)
    const failing: Migration = { ...V9_STEP, sql: `${V9_STEP.sql}\nSELECT * FROM no_such_table;` }
    await expect(runMigrations(db, [...UP_TO_V8, failing])).rejects.toThrow(/no_such_table/)
    await expectStillV8(db, before, logBefore, schema)
  })
})

// ---------------------------------------------------------------------------
// behaviour of the new columns
// ---------------------------------------------------------------------------

describe('the v9 columns', () => {
  const insertTask = (db: Driver, cols: Record<string, string | number | null>) => {
    const names = Object.keys(cols)
    return db.run(
      `INSERT INTO tasks (id, household_id, title${names.map((n) => `, ${n}`).join('')}) VALUES ('t9', 'h1', 'New'${names.map(() => ', ?').join('')})`,
      Object.values(cols)
    )
  }

  it('the change_log triggers cover every new column: a change is logged and bumps updated_at, a no-op is not', async () => {
    const db = await v8Database()
    await runMigrations(db, UP_TO_V9)
    for (const table of ['tasks', 'task_completions']) {
      const sql = (await db.get<{ sql: string }>(`SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?`, [`${table}_au`]))!.sql
      for (const col of await columns(db, table)) {
        expect(sql, `${table}.${col}`).toContain(`OLD."${col}"`)
        expect(sql, `${table}.${col}`).toContain(`NEW."${col}"`)
      }
    }
    await db.run('DELETE FROM change_log')
    await db.run(`UPDATE tasks SET due_date = due_date, repeat_mode = repeat_mode WHERE id = 't1'`)
    expect(await changeLog(db)).toEqual([])
    for (const [col, value] of [
      ['time_block', 'morning'],
      ['due_date', '2026-12-20'],
      ['due_time', '07:30'],
      ['end_date', '2027-01-31'],
      ['repeat_every_days', 3],
    ] as const) {
      await db.run(`UPDATE tasks SET ${col} = ? WHERE id = 't1'`, [value])
    }
    await db.run(`UPDATE tasks SET repeat_mode = 'completion' WHERE id = 't1'`)
    expect((await db.get<{ updated_at: string }>(`SELECT updated_at FROM tasks WHERE id = 't1'`))!.updated_at).not.toBe(OLD)
    expect((await changeLog(db)).map((r) => [r.table_name, r.row_id, r.op])).toEqual(Array(6).fill(['tasks', 't1', 'U']))
  })

  it.each([
    ['an unknown time block', { time_block: 'night' }],
    ['a due date that is not a date', { due_date: '20-12-2026' }],
    ['a due time out of range', { due_time: '24:00' }],
    ['a due time without minutes', { due_time: '7' }],
    ['an end date before the due date', { due_date: '2026-12-20', end_date: '2026-12-19' }],
    ['an unknown repeat mode', { repeat_mode: 'weekly' }],
    ['completion mode without an interval', { repeat_mode: 'completion' }],
    ['an interval of 0', { repeat_every_days: 0 }],
    ['an interval over a year', { repeat_every_days: 366 }],
  ])('CHECK refuses %s', async (_label, cols) => {
    const db = await freshV9()
    await db.exec(`INSERT INTO households (id, name) VALUES ('h1', 'Home')`)
    await expect(insertTask(db, cols as Record<string, string | number | null>)).rejects.toThrow(/CHECK/)
  })

  it('CHECK accepts every valid combination', async () => {
    const db = await freshV9()
    await db.exec(`INSERT INTO households (id, name) VALUES ('h1', 'Home')`)
    await insertTask(db, {
      time_block: 'evening',
      due_date: '2026-12-20',
      due_time: '23:59',
      end_date: '2026-12-20',
      repeat_mode: 'completion',
      repeat_every_days: 365,
    })
    await db.run(`UPDATE tasks SET due_time = '00:00', end_date = NULL, repeat_mode = 'schedule', repeat_every_days = NULL WHERE id = 't9'`)
    expect(await db.get(`SELECT due_time, repeat_mode FROM tasks WHERE id = 't9'`)).toEqual({ due_time: '00:00', repeat_mode: 'schedule' })
  })

  it('a skipped completion must earn 0 stars; status is done or skipped', async () => {
    const db = await v8Database()
    await runMigrations(db, UP_TO_V9)
    await expect(
      db.run(`INSERT INTO task_completions (id, task_id, member_id, stars_earned, status) VALUES ('s1', 't1', 'm2', 3, 'skipped')`)
    ).rejects.toThrow(/CHECK/)
    await expect(
      db.run(`INSERT INTO task_completions (id, task_id, member_id, stars_earned, status) VALUES ('s1', 't1', 'm2', 0, 'later')`)
    ).rejects.toThrow(/CHECK/)
    await db.run(`INSERT INTO task_completions (id, task_id, member_id, stars_earned, status) VALUES ('s1', 't1', 'm2', 0, 'skipped')`)
    await expect(db.run(`UPDATE task_completions SET stars_earned = 3 WHERE id = 's1'`)).rejects.toThrow(/CHECK/)
    // A plain insert (an older build on this database) is a completion.
    await db.run(`INSERT INTO task_completions (id, task_id, member_id, stars_earned) VALUES ('s2', 't1', 'm2', 3)`)
    expect(await db.get(`SELECT status FROM task_completions WHERE id = 's2'`)).toEqual({ status: 'done' })
  })
})
