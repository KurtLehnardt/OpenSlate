/**
 * Schema v4 (event_members, task_members): above all, the upgrade of existing
 * databases. Real iPads hold v3 data (and possibly v1 or v2 data, on a device
 * that skipped updates), so each upgrade starts from the SHIPPED schema of
 * that version (testing/vN-schema.json), not from the current code's steps.
 * Everything runs real SQL on node:sqlite with the device's pragmas.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Driver } from './driver'
import { MIGRATIONS, SCHEMA_VERSION, runMigrations, type Migration } from './migrations'
import { openNodeDriver } from './testing/node-driver'
import {
  V3_SCHEMA,
  V4_SCHEMA,
  buildShippedV1,
  buildShippedV2,
  buildShippedV3,
  schemaObjects,
  sha256,
} from './testing/v1-fixture'

// lib/utils imports the React Native polyfill (Flow source); Node has crypto already.
vi.mock('react-native-get-random-values', () => ({}))

const UP_TO_V3 = MIGRATIONS.filter((m) => m.v <= 3)
// Pinned to the steps this file tests: later steps have their own files.
const UP_TO_V4 = MIGRATIONS.filter((m) => m.v <= 4)
const V4_STEP = MIGRATIONS.find((m) => m.v === 4)!

/** Every table that existed at v3, parents first. */
const V3_TABLES = [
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
  'notification_prefs',
] as const

const OLD = '2000-01-01T00:00:00.000Z'
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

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
const triggerSql = async (d: Driver, name: string) =>
  (await d.get<{ sql: string }>(`SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?`, [name]))?.sql
const tableExists = async (d: Driver, name: string) =>
  !!(await d.get(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`, [name]))

async function snapshotV3(d: Driver): Promise<Record<string, Record<string, unknown>[]>> {
  const out: Record<string, Record<string, unknown>[]> = {}
  for (const t of V3_TABLES) out[t] = await d.all(`SELECT * FROM "${t}" ORDER BY id`)
  out.kv = await d.all('SELECT key, value FROM kv ORDER BY key')
  return out
}

async function schemaByName(d: Driver) {
  return d.all<{ type: string; name: string; tbl_name: string; sql: string | null }>(
    `SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name`
  )
}

/** The join rows as (parent, member) pairs, sorted. */
const pairs = async (d: Driver, table: 'event_members' | 'task_members') =>
  d.all<{ p: string; m: string }>(
    `SELECT ${table === 'event_members' ? 'event_id' : 'task_id'} AS p, member_id AS m FROM ${table} ORDER BY p, m`
  )

/**
 * A realistic household, in plain SQL every version since v1 accepts (no
 * meal_id, no list_type, no pantry): assigned and unassigned events (a series
 * with an override, an all-day event), assigned and unassigned tasks with
 * completions, a soft-deleted member who still owns an event and a task.
 */
async function seedCommon(d: Driver): Promise<void> {
  await d.exec(`
    INSERT INTO households (id, name, timezone, settings) VALUES ('h1', 'Home "quoted" é', 'Pacific/Auckland', '{"week_start":1}');
    INSERT INTO members (id, household_id, name, role, color, sort_order, deleted_at) VALUES
      ('m1', 'h1', 'Ann', 'admin', '#f00', 0, NULL),
      ('m2', 'h1', 'Bo', 'child', '#0f0', 1, NULL),
      ('m3', 'h1', 'Cy', 'member', '#00f', 2, '2026-03-01T00:00:00.000Z');

    INSERT INTO events (id, household_id, member_id, title, start_time, end_time, recurrence_rule, exdates)
      VALUES ('e1', 'h1', 'm2', 'Soccer', '2026-12-01T17:00:00', '2026-12-01T18:00:00', 'FREQ=WEEKLY;BYDAY=TU', '["2026-12-08T17:00:00"]');
    INSERT INTO events (id, household_id, member_id, title, start_time, recurrence_parent_id, original_start)
      VALUES ('e2', 'h1', 'm1', 'Soccer (moved)', '2026-12-15T18:00:00', 'e1', '2026-12-15T17:00:00');
    INSERT INTO events (id, household_id, title, start_time, all_day) VALUES ('e3', 'h1', 'Holiday', '2026-12-25T00:00:00', 1);
    INSERT INTO events (id, household_id, member_id, title, start_time) VALUES ('e4', 'h1', 'm3', 'Old club', '2026-01-10T09:00:00');

    INSERT INTO tasks (id, household_id, assigned_member_id, title, star_value, recurrence) VALUES
      ('t1', 'h1', 'm2', 'Dishes', 3, 'daily'),
      ('t2', 'h1', NULL, 'Unassigned', 1, NULL),
      ('t3', 'h1', 'm1', 'Laundry', 2, 'weekly'),
      ('t4', 'h1', 'm3', 'Old chore', 1, NULL);
    INSERT INTO task_completions (id, task_id, member_id, stars_earned) VALUES ('c1', 't1', 'm2', 3), ('c2', 't3', 'm1', 2);

    INSERT INTO lists (id, household_id, name, is_default) VALUES ('l1', 'h1', 'Groceries', 1);
    INSERT INTO list_items (id, list_id, text, checked) VALUES ('li1', 'l1', 'Milk', 1);
    INSERT INTO rewards (id, household_id, title, star_cost) VALUES ('rw1', 'h1', 'Ice cream', 5);
    INSERT INTO reward_redemptions (id, reward_id, member_id, stars_spent, status, approved_by) VALUES ('rd1', 'rw1', 'm2', 5, 'approved', 'm1');
    INSERT INTO notification_prefs (id, event_reminder_minutes) VALUES ('device', 30);
    INSERT INTO kv (key, value) VALUES ('onboarding_complete', '1'), ('current_member_id', 'm1');
  `)
}

const EXPECTED_EVENT_PAIRS = [
  { p: 'e1', m: 'm2' },
  { p: 'e2', m: 'm1' },
  { p: 'e4', m: 'm3' },
]
const EXPECTED_TASK_PAIRS = [
  { p: 't1', m: 'm2' },
  { p: 't3', m: 'm1' },
  { p: 't4', m: 'm3' },
]

/** A database at exactly the shipped v3 schema, populated like a real device. */
async function v3Database(location?: string): Promise<TestDb> {
  const d = track(openNodeDriver(location))
  await buildShippedV3(d)
  expect(await userVersion(d)).toBe(3)
  expect(await tableExists(d, 'event_members')).toBe(false)
  await seedCommon(d)
  await d.exec(`
    INSERT INTO lists (id, household_id, name, list_type) VALUES ('l2', 'h1', 'Chores', 'todo');
    INSERT INTO recipes (id, household_id, title) VALUES ('r1', 'h1', 'Tacos');
    INSERT INTO meals (id, household_id, date, meal_type, title, recipe_id) VALUES ('ml1', 'h1', '2026-12-06', 'dinner', 'Tacos', 'r1');
    INSERT INTO events (id, household_id, title, start_time, meal_id) VALUES ('em1', 'h1', 'Tacos', '2026-12-06T18:00:00', 'ml1');
    INSERT INTO pantry_items (id, household_id, name, name_key, quantity) VALUES ('p1', 'h1', 'Rice', 'rice', '1/2');
  `)
  for (const t of V3_TABLES) await d.run(`UPDATE "${t}" SET updated_at = ?`, [OLD])
  // Pending sync work, like a real device would have.
  await d.run(`DELETE FROM change_log WHERE seq % 3 = 0`)
  return d
}

const freshV4 = async () => {
  const d = track(openNodeDriver())
  await runMigrations(d, UP_TO_V4)
  return d
}

/** Checks every upgraded database must pass. */
async function expectHealthyV4(d: Driver): Promise<void> {
  expect(await userVersion(d)).toBe(4)
  expect(await d.all('PRAGMA foreign_key_check')).toEqual([])
  expect(await d.get('PRAGMA integrity_check')).toEqual({ integrity_check: 'ok' })
  expect(await d.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 })
}

// ---------------------------------------------------------------------------
// golden schemas
// ---------------------------------------------------------------------------

describe('v4 golden schema', () => {
  const strip = (objs: { type: string; name: string; tbl_name: string; sha256: string | null }[]) =>
    objs.map(({ type, name, tbl_name, sha256: h }) => ({ type, name, tbl_name, sha256: h }))

  it('the fixture is self-consistent (each sha256 matches its SQL)', () => {
    expect(V4_SCHEMA.userVersion).toBe(4)
    for (const o of V4_SCHEMA.objects) expect(o.sha256, o.name).toBe(o.sql === null ? null : sha256(o.sql))
  })

  it("the current code's steps up to v3 still produce exactly the shipped v3 sqlite_master", async () => {
    const d = track(openNodeDriver())
    expect(await runMigrations(d, UP_TO_V3)).toBe(3)
    expect(strip(await schemaObjects(d))).toEqual(strip(V3_SCHEMA.objects))
  })

  it('a fresh install produces exactly the v4 golden sqlite_master', async () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(4)
    expect(V4_STEP.name).toBe('multi_member')
    expect(V4_STEP.fkOff).toBeUndefined()
    const d = await freshV4()
    expect(strip(await schemaObjects(d))).toEqual(strip(V4_SCHEMA.objects))
  })

  it('v4 only adds objects: every v3 object is unchanged, the new ones are the two tables, indexes and triggers', () => {
    const byName = (f: typeof V3_SCHEMA) => new Map(f.objects.map((o) => [`${o.type}:${o.name}`, o.sha256]))
    const v3 = byName(V3_SCHEMA)
    const v4 = byName(V4_SCHEMA)
    for (const [k, h] of v3) expect(v4.get(k), k).toBe(h)
    const added = [...v4.keys()].filter((k) => !v3.has(k)).sort()
    expect(added).toEqual(
      [
        'index:event_members_member',
        'index:sqlite_autoindex_event_members_1',
        'index:sqlite_autoindex_event_members_2',
        'index:task_members_member',
        'index:sqlite_autoindex_task_members_1',
        'index:sqlite_autoindex_task_members_2',
        'table:event_members',
        'table:task_members',
        'trigger:event_members_ai',
        'trigger:event_members_ad',
        'trigger:event_members_au',
        'trigger:task_members_ai',
        'trigger:task_members_ad',
        'trigger:task_members_au',
      ].sort()
    )
  })

  it('the join tables cascade from their parent and from the member, and the pair is unique', async () => {
    const d = await freshV4()
    for (const [table, parent, key] of [
      ['event_members', 'events', 'event_id'],
      ['task_members', 'tasks', 'task_id'],
    ] as const) {
      const fks = await d.all<{ table: string; from: string; on_delete: string }>(`PRAGMA foreign_key_list(${table})`)
      const byFrom = (a: { from: string }, b: { from: string }) => a.from.localeCompare(b.from)
      expect(fks.map(({ table: t, from, on_delete }) => ({ t, from, on_delete })).sort(byFrom)).toEqual(
        [
          { t: parent, from: key, on_delete: 'CASCADE' },
          { t: 'members', from: 'member_id', on_delete: 'CASCADE' },
        ].sort(byFrom)
      )
      expect(await columns(d, table)).toEqual(['id', key, 'member_id', 'created_at', 'updated_at'])
      const idx = await d.all<{ name: string; unique: number }>(`PRAGMA index_list(${table})`)
      const uniqueCols = await Promise.all(
        idx.filter((i) => i.unique === 1).map(async (i) => (await d.all<{ name: string }>(`PRAGMA index_info("${i.name}")`)).map((c) => c.name))
      )
      expect(uniqueCols).toContainEqual([key, 'member_id'])
    }
  })
})

// ---------------------------------------------------------------------------
// upgrades from every shipped version
// ---------------------------------------------------------------------------

describe('upgrading a populated v3 database to v4', () => {
  it('keeps every row, back-fills one join row per assignment, logs nothing and touches no timestamp', async () => {
    const db = await v3Database()
    const before = await snapshotV3(db)
    const logBefore = await changeLog(db)
    const schemaBefore = await schemaByName(db)
    expect(logBefore.length).toBeGreaterThan(10)

    expect(await runMigrations(db, UP_TO_V4)).toBe(4)
    await expectHealthyV4(db)

    // No v3 row (or kv key) changed, timestamps included.
    expect(await snapshotV3(db)).toEqual(before)
    for (const e of (await snapshotV3(db)).events) expect(e.updated_at).toBe(OLD)
    // No sync noise: the change_log is exactly what it was.
    expect(await changeLog(db)).toEqual(logBefore)
    // Every v3 schema object is untouched.
    const after = await schemaByName(db)
    for (const o of schemaBefore) expect(after).toContainEqual(o)

    expect(await pairs(db, 'event_members')).toEqual(EXPECTED_EVENT_PAIRS)
    expect(await pairs(db, 'task_members')).toEqual(EXPECTED_TASK_PAIRS)
    const ids = (await db.all<{ id: string }>('SELECT id FROM event_members UNION ALL SELECT id FROM task_members')).map((r) => r.id)
    expect(ids).toHaveLength(6)
    expect(new Set(ids).size).toBe(6)
    for (const id of ids) expect(id).toMatch(UUID_V4)
    // Join rows carry their parent's created_at.
    expect(await db.get(`SELECT j.created_at = e.created_at AS same FROM event_members j JOIN events e ON e.id = j.event_id WHERE e.id = 'e1'`)).toEqual({
      same: 1,
    })
  })

  it('ends with exactly the schema of a fresh v4 install (every name and SQL, triggers included)', async () => {
    const db = await v3Database()
    await runMigrations(db, UP_TO_V4)
    expect(await schemaByName(db)).toEqual(await schemaByName(await freshV4()))
  })

  it('upgrades an on-disk v3 file across a close and reopen (as on the device)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'openslate-v4-'))
    try {
      const file = join(dir, 'openslate.db')
      const v3 = await v3Database(file)
      const before = await snapshotV3(v3)
      const logBefore = await changeLog(v3)
      untrack(v3)

      const reopened = track(openNodeDriver(file))
      expect(await userVersion(reopened)).toBe(3)
      expect(await runMigrations(reopened, UP_TO_V4)).toBe(4)
      untrack(reopened)

      const again = track(openNodeDriver(file))
      expect(await runMigrations(again, UP_TO_V4)).toBe(4) // idempotent: no second back-fill
      await expectHealthyV4(again)
      expect(await snapshotV3(again)).toEqual(before)
      expect(await changeLog(again)).toEqual(logBefore)
      expect(await pairs(again, 'event_members')).toEqual(EXPECTED_EVENT_PAIRS)
      expect(await pairs(again, 'task_members')).toEqual(EXPECTED_TASK_PAIRS)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('upgrading older shipped databases straight to v4', () => {
  for (const [label, build] of [
    ['v1', buildShippedV1],
    ['v2', buildShippedV2],
  ] as const) {
    it(`a populated shipped ${label} database reaches v4 with every row kept and every member back-filled`, async () => {
      const d = track(openNodeDriver())
      await build(d)
      await seedCommon(d)
      const tables = V3_TABLES.filter((t) => t !== 'pantry_items' || label !== 'v1')
      const before: Record<string, unknown[]> = {}
      for (const t of tables) before[t] = await d.all(`SELECT * FROM "${t}" ORDER BY id`)
      const logBefore = await changeLog(d)

      expect(await runMigrations(d, UP_TO_V4)).toBe(4)
      await expectHealthyV4(d)
      for (const t of tables) {
        const after = await d.all<Record<string, unknown>>(`SELECT * FROM "${t}" ORDER BY id`)
        // Later steps only add columns with defaults.
        const strip = (r: Record<string, unknown>) => {
          const { meal_id: _m, list_type: _l, ...rest } = r
          return rest
        }
        expect(after.map(strip), t).toEqual((before[t] as Record<string, unknown>[]).map(strip))
      }
      expect(await changeLog(d)).toEqual(logBefore)
      expect(await pairs(d, 'event_members')).toEqual(EXPECTED_EVENT_PAIRS)
      expect(await pairs(d, 'task_members')).toEqual(EXPECTED_TASK_PAIRS)
      expect(await schemaByName(d)).toEqual(await schemaByName(await freshV4()))
    })
  }

  it('an empty v3 database (onboarding not finished) upgrades with empty join tables', async () => {
    const d = track(openNodeDriver())
    await buildShippedV3(d)
    expect(await runMigrations(d, UP_TO_V4)).toBe(4)
    await expectHealthyV4(d)
    expect(await d.get('SELECT (SELECT count(*) FROM event_members) + (SELECT count(*) FROM task_members) AS n')).toEqual({ n: 0 })
  })
})

// ---------------------------------------------------------------------------
// interrupted migration
// ---------------------------------------------------------------------------

describe('an interrupted v4 migration', () => {
  async function expectStillV3(db: Driver, before: unknown, logBefore: unknown[], schema: unknown) {
    expect(await userVersion(db)).toBe(3)
    expect(await tableExists(db, 'event_members')).toBe(false)
    expect(await tableExists(db, 'task_members')).toBe(false)
    expect(await schemaByName(db)).toEqual(schema)
    expect(await snapshotV3(db)).toEqual(before)
    expect(await changeLog(db)).toEqual(logBefore)
    expect(await db.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 })
  }

  it('rolls back a crash after the back-fill and the triggers, then succeeds on the next launch', async () => {
    const db = await v3Database()
    const before = await snapshotV3(db)
    const logBefore = await changeLog(db)
    const schema = await schemaByName(db)
    const failing: Migration = {
      ...V4_STEP,
      run: async (t) => {
        await V4_STEP.run!(t)
        // Writes that would be logged, then the app dies.
        await t.run(`INSERT INTO event_members (id, event_id, member_id) VALUES ('x', 'e3', 'm1')`)
        await t.run(`UPDATE events SET title = 'changed' WHERE id = 'e1'`)
        throw new Error('power cut')
      },
    }
    await expect(runMigrations(db, [...UP_TO_V3, failing])).rejects.toThrow('Migration v4 (multi_member) failed: power cut')
    await expectStillV3(db, before, logBefore, schema)

    expect(await runMigrations(db, UP_TO_V4)).toBe(4)
    await expectHealthyV4(db)
    expect(await snapshotV3(db)).toEqual(before)
    expect(await changeLog(db)).toEqual(logBefore)
    expect(await pairs(db, 'event_members')).toEqual(EXPECTED_EVENT_PAIRS)
  })

  it('rolls back a failure in the SQL after the first CREATE TABLE', async () => {
    const db = await v3Database()
    const before = await snapshotV3(db)
    const logBefore = await changeLog(db)
    const schema = await schemaByName(db)
    const failing: Migration = { ...V4_STEP, sql: `${V4_STEP.sql}\nSELECT * FROM no_such_table;` }
    await expect(runMigrations(db, [...UP_TO_V3, failing])).rejects.toThrow(/no_such_table/)
    await expectStillV3(db, before, logBefore, schema)
  })

  it('skips a dangling legacy member reference instead of failing (the device must never get stuck at v3)', async () => {
    const db = await v3Database()
    // A broken row a device could only have if foreign keys were ever off.
    await db.exec('PRAGMA foreign_keys = OFF')
    await db.run(`INSERT INTO tasks (id, household_id, assigned_member_id, title) VALUES ('tx', 'h1', 'ghost', 'Broken')`)
    await db.exec('PRAGMA foreign_keys = ON')
    const before = await snapshotV3(db)
    expect(await runMigrations(db, UP_TO_V4)).toBe(4)
    expect(await userVersion(db)).toBe(4)
    expect(await snapshotV3(db)).toEqual(before) // the legacy value is kept
    expect(await pairs(db, 'task_members')).toEqual(EXPECTED_TASK_PAIRS)
  })
})

// ---------------------------------------------------------------------------
// behaviour of the new tables
// ---------------------------------------------------------------------------

describe('the v4 join tables', () => {
  it('log I, U and D like every synced table, bump updated_at, and log nothing for a no-op update', async () => {
    const db = await v3Database()
    await runMigrations(db, UP_TO_V4)
    for (const table of ['event_members', 'task_members']) {
      const sql = await triggerSql(db, `${table}_au`)
      for (const col of await columns(db, table)) {
        expect(sql).toContain(`OLD."${col}"`)
        expect(sql).toContain(`NEW."${col}"`)
      }
    }
    await db.run('DELETE FROM change_log')
    await db.run(`INSERT INTO event_members (id, event_id, member_id) VALUES ('j1', 'e3', 'm1')`)
    await db.run(`INSERT INTO task_members (id, task_id, member_id) VALUES ('j2', 't2', 'm2')`)
    await db.run(`UPDATE event_members SET updated_at = ? WHERE id = 'j1'`, [OLD])
    await db.run('DELETE FROM change_log')

    await db.run(`UPDATE event_members SET member_id = member_id WHERE id = 'j1'`) // no-op
    expect(await changeLog(db)).toEqual([])
    expect(await db.get(`SELECT updated_at FROM event_members WHERE id = 'j1'`)).toEqual({ updated_at: OLD })

    await db.run(`UPDATE event_members SET member_id = 'm2' WHERE id = 'j1'`)
    expect((await db.get<{ updated_at: string }>(`SELECT updated_at FROM event_members WHERE id = 'j1'`))!.updated_at).not.toBe(OLD)
    await db.run(`DELETE FROM task_members WHERE id = 'j2'`)
    expect(await db.all('SELECT table_name, row_id, op FROM change_log ORDER BY seq')).toEqual([
      { table_name: 'event_members', row_id: 'j1', op: 'U' },
      { table_name: 'task_members', row_id: 'j2', op: 'D' },
    ])
  })

  it('cascade: deleting an event or a task removes its member rows, logged as D', async () => {
    const db = await v3Database()
    await runMigrations(db, UP_TO_V4)
    const e1 = (await db.get<{ id: string }>(`SELECT id FROM event_members WHERE event_id = 'e1'`))!.id
    const e2 = (await db.get<{ id: string }>(`SELECT id FROM event_members WHERE event_id = 'e2'`))!.id
    const t1 = (await db.get<{ id: string }>(`SELECT id FROM task_members WHERE task_id = 't1'`))!.id
    await db.run('DELETE FROM change_log')

    // e2 is an override of e1: the series delete cascades twice.
    await db.run(`DELETE FROM events WHERE id = 'e1'`)
    await db.run(`DELETE FROM tasks WHERE id = 't1'`)
    expect(await pairs(db, 'event_members')).toEqual([{ p: 'e4', m: 'm3' }])
    expect(await pairs(db, 'task_members')).toEqual([
      { p: 't3', m: 'm1' },
      { p: 't4', m: 'm3' },
    ])
    const ops = await db.all('SELECT table_name, row_id, op FROM change_log ORDER BY seq')
    expect(ops).toEqual(
      expect.arrayContaining([
        { table_name: 'event_members', row_id: e1, op: 'D' },
        { table_name: 'event_members', row_id: e2, op: 'D' },
        { table_name: 'task_members', row_id: t1, op: 'D' },
        { table_name: 'events', row_id: 'e1', op: 'D' },
        { table_name: 'tasks', row_id: 't1', op: 'D' },
      ])
    )
    // The completion survives its task (ON DELETE SET NULL, v1).
    expect(await db.get(`SELECT task_id FROM task_completions WHERE id = 'c1'`)).toEqual({ task_id: null })
  })

  it('cascade: hard-deleting a member removes it from every event and task; the others stay', async () => {
    const db = await v3Database()
    await runMigrations(db, UP_TO_V4)
    await db.run(`INSERT INTO event_members (id, event_id, member_id) VALUES ('j1', 'e1', 'm1')`)
    await db.run(`DELETE FROM reward_redemptions`)
    await db.run(`DELETE FROM members WHERE id = 'm2'`)
    expect(await pairs(db, 'event_members')).toEqual([
      { p: 'e1', m: 'm1' },
      { p: 'e2', m: 'm1' },
      { p: 'e4', m: 'm3' },
    ])
    expect(await pairs(db, 'task_members')).toEqual([
      { p: 't3', m: 'm1' },
      { p: 't4', m: 'm3' },
    ])
    // The legacy column follows v1's ON DELETE SET NULL.
    expect(await db.get(`SELECT member_id FROM events WHERE id = 'e1'`)).toEqual({ member_id: null })
    expect(await db.all('PRAGMA foreign_key_check')).toEqual([])
  })

  it('rejects a repeated pair, an unknown event, task or member, and a NULL', async () => {
    const db = await freshV4()
    await seedCommon(db)
    await db.run(`INSERT INTO event_members (id, event_id, member_id) VALUES ('j1', 'e1', 'm1')`)
    await expect(db.run(`INSERT INTO event_members (id, event_id, member_id) VALUES ('j2', 'e1', 'm1')`)).rejects.toThrow(/UNIQUE/)
    await expect(db.run(`INSERT INTO event_members (id, event_id, member_id) VALUES ('j3', 'nope', 'm1')`)).rejects.toThrow(/FOREIGN KEY/)
    await expect(db.run(`INSERT INTO task_members (id, task_id, member_id) VALUES ('j4', 't1', 'nope')`)).rejects.toThrow(/FOREIGN KEY/)
    await expect(db.run(`INSERT INTO task_members (id, task_id, member_id) VALUES ('j5', 't1', NULL)`)).rejects.toThrow(/NOT NULL/)
  })
})
