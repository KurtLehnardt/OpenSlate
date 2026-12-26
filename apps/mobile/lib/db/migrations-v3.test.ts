/**
 * Schema v3 (lists.list_type): above all, the upgrade of an existing v2
 * database (real iPads hold v2 data with real lists). The v2 database is built
 * from the shipped v2 schema (testing/v2-schema.json), not from the current
 * code's steps, so these tests upgrade what devices really have. Everything
 * runs real SQL on node:sqlite with the device's pragmas.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Driver } from './driver'
import { MIGRATIONS, SCHEMA_VERSION, runMigrations, type Migration } from './migrations'
import { decodeRow } from './rows'
import { openNodeDriver } from './testing/node-driver'
import { V2_SCHEMA, V3_SCHEMA, buildShippedV2, schemaObjects, sha256 } from './testing/v1-fixture'

// lib/utils imports the React Native polyfill (Flow source); Node has crypto already.
vi.mock('react-native-get-random-values', () => ({}))
const { createRepos } = await import('./repos/index')

const UP_TO_V2 = MIGRATIONS.filter((m) => m.v <= 2)
/** v3 is no longer the newest step: these tests pin the upgrade to exactly v3. */
const UP_TO_V3 = MIGRATIONS.filter((m) => m.v <= 3)
const V3_STEP = MIGRATIONS.find((m) => m.v === 3)!

/** Every table that existed at v2, parents first. */
const V2_TABLES = [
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

/** Every row of every v2 table (and kv), by primary key. */
async function snapshotV2(d: Driver): Promise<Record<string, Record<string, unknown>[]>> {
  const out: Record<string, Record<string, unknown>[]> = {}
  for (const t of V2_TABLES) out[t] = await d.all(`SELECT * FROM "${t}" ORDER BY id`)
  out.kv = await d.all('SELECT key, value FROM kv ORDER BY key')
  return out
}

/** sqlite_master by (type, name): names and SQL, independent of rowid order. */
async function schemaByName(d: Driver) {
  return d.all<{ type: string; name: string; tbl_name: string; sql: string | null }>(
    `SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name`
  )
}

/** Schema objects other than the ones v3 is allowed to change (lists and its triggers). */
async function untouchedSchema(d: Driver) {
  return d.all(
    `SELECT type, name, tbl_name, sql FROM sqlite_master
      WHERE name NOT IN ('lists', 'lists_ai', 'lists_au', 'lists_ad')
      ORDER BY type, name`
  )
}

/**
 * A realistic v2 household: several lists (a default Groceries list, others
 * with checked and unchecked items, an empty one), pantry items, a meal-linked
 * event, and every other v2 table populated. Plain v2 SQL only (no list_type).
 */
async function seedV2(d: Driver): Promise<void> {
  await d.exec(`
    INSERT INTO households (id, name, timezone, sleep_start, sleep_end, settings)
      VALUES ('h1', 'Home "quoted" é', 'Pacific/Auckland', '21:00', '06:30', '{"week_start":1}');
    INSERT INTO members (id, household_id, name, role, color, sort_order) VALUES
      ('m1', 'h1', 'Ann', 'admin', '#f00', 0),
      ('m2', 'h1', 'Bo', 'child', '#0f0', 1);

    INSERT INTO events (id, household_id, member_id, title, start_time, end_time, recurrence_rule, exdates)
      VALUES ('e1', 'h1', 'm2', 'Soccer', '2026-12-01T17:00:00', '2026-12-01T18:00:00', 'FREQ=WEEKLY;BYDAY=TU', '["2026-12-08T17:00:00"]');
    INSERT INTO tasks (id, household_id, assigned_member_id, title, star_value) VALUES ('t1', 'h1', 'm2', 'Dishes', 3);
    INSERT INTO task_completions (id, task_id, member_id, stars_earned) VALUES ('c1', 't1', 'm2', 3);

    INSERT INTO lists (id, household_id, name, is_default, sort_order) VALUES
      ('l1', 'h1', 'Groceries', 1, 0),
      ('l2', 'h1', 'Hardware', 0, 1),
      ('l3', 'h1', 'Chores before guests', 0, 2),
      ('l4', 'h1', 'Empty "list" é', 0, 3);
    INSERT INTO list_items (id, list_id, text, checked, sort_order) VALUES
      ('li1', 'l1', 'Milk', 1, 0), ('li2', 'l1', 'Eggs', 0, 1), ('li3', 'l1', '2 cups flour', 0, 2),
      ('li4', 'l2', 'Nails', 0, 0),
      ('li5', 'l3', 'Vacuum', 1, 0), ('li6', 'l3', 'Clean bathroom', 0, 1);

    INSERT INTO recipes (id, household_id, title, ingredients, instructions, tags)
      VALUES ('r1', 'h1', 'Tacos', '[{"item":"tortillas","quantity":"8"}]', '["Cook"]', '["dinner"]');
    INSERT INTO meals (id, household_id, date, meal_type, title, recipe_id) VALUES ('ml1', 'h1', '2026-12-06', 'dinner', 'Tacos', 'r1');
    INSERT INTO events (id, household_id, title, start_time, meal_id) VALUES ('em1', 'h1', 'Tacos', '2026-12-06T18:00:00', 'ml1');

    INSERT INTO rewards (id, household_id, title, star_cost) VALUES ('rw1', 'h1', 'Ice cream', 5);
    INSERT INTO reward_redemptions (id, reward_id, member_id, stars_spent, status, approved_by) VALUES ('rd1', 'rw1', 'm2', 5, 'approved', 'm1');
    INSERT INTO pantry_items (id, household_id, name, name_key, quantity, unit, expires_on, is_staple) VALUES
      ('p1', 'h1', 'Rice', 'rice', '1/2', 'kg', '2027-01-31', 1),
      ('p2', 'h1', 'Salt', 'salt', NULL, NULL, NULL, 0);

    INSERT INTO notification_prefs (id, event_reminder_minutes) VALUES ('device', 30);
    INSERT INTO kv (key, value) VALUES ('onboarding_complete', '1'), ('current_member_id', 'm1');
  `)
  // Old timestamps everywhere, so any touch by the migration would show.
  for (const t of V2_TABLES) await d.run(`UPDATE "${t}" SET updated_at = ?`, [OLD])
  // Leave pending sync work in the log, like a real device would have.
  await d.run(`DELETE FROM change_log WHERE seq % 3 = 0`)
}

/** A database at exactly the shipped v2 schema with seeded data. */
async function v2Database(location?: string): Promise<TestDb> {
  const d = track(openNodeDriver(location))
  await buildShippedV2(d)
  expect(await userVersion(d)).toBe(2)
  expect(await columns(d, 'lists')).not.toContain('list_type')
  await seedV2(d)
  return d
}

const freshV3 = async () => {
  const d = track(openNodeDriver())
  await runMigrations(d, UP_TO_V3)
  return d
}

// ---------------------------------------------------------------------------
// golden schemas
// ---------------------------------------------------------------------------

describe('v2 and v3 golden schemas', () => {
  const strip = (objs: { type: string; name: string; tbl_name: string; sha256: string | null }[]) =>
    objs.map(({ type, name, tbl_name, sha256: h }) => ({ type, name, tbl_name, sha256: h }))

  it('the fixtures are self-consistent (each sha256 matches its SQL)', () => {
    expect(V2_SCHEMA.userVersion).toBe(2)
    expect(V3_SCHEMA.userVersion).toBe(3)
    for (const f of [V2_SCHEMA, V3_SCHEMA]) {
      expect(f.objects.length).toBeGreaterThan(50)
      for (const o of f.objects) expect(o.sha256, o.name).toBe(o.sql === null ? null : sha256(o.sql))
    }
  })

  it("the current code's steps up to v2 still produce exactly the shipped v2 sqlite_master", async () => {
    const d = track(openNodeDriver())
    expect(await runMigrations(d, UP_TO_V2)).toBe(2)
    expect(strip(await schemaObjects(d))).toEqual(strip(V2_SCHEMA.objects))
  })

  it("the current code's steps up to v3 still produce exactly the v3 golden sqlite_master", async () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(3)
    expect(V3_STEP.name).toBe('list_types')
    const d = await freshV3()
    expect(strip(await schemaObjects(d))).toEqual(strip(V3_SCHEMA.objects))
  })

  it('v3 differs from v2 only in the lists table and its three triggers', () => {
    const byName = (f: typeof V2_SCHEMA) => new Map(f.objects.map((o) => [`${o.type}:${o.name}`, o.sha256]))
    const v2 = byName(V2_SCHEMA)
    const v3 = byName(V3_SCHEMA)
    expect([...v3.keys()].sort()).toEqual([...v2.keys()].sort())
    const changed = [...v3.keys()].filter((k) => v3.get(k) !== v2.get(k)).sort()
    expect(changed).toEqual(['table:lists', 'trigger:lists_au'])
    // lists_ai / lists_ad do not list columns, so they are re-created identical.
  })
})

// ---------------------------------------------------------------------------
// upgrade of a populated v2 database
// ---------------------------------------------------------------------------

describe('upgrading a populated v2 database to v3', () => {
  it('keeps every row, makes every list a shopping list, logs nothing and touches no timestamp', async () => {
    const db = await v2Database()
    const before = await snapshotV2(db)
    const logBefore = await changeLog(db)
    const schemaBefore = await untouchedSchema(db)
    expect(logBefore.length).toBeGreaterThan(10)
    expect(before.lists).toHaveLength(4)
    expect(before.list_items).toHaveLength(6)

    expect(await runMigrations(db, UP_TO_V3)).toBe(3)
    expect(await userVersion(db)).toBe(3)

    const after = await snapshotV2(db)
    expect(after.lists).toEqual(before.lists.map((r) => ({ ...r, list_type: 'shopping' })))
    for (const t of [...V2_TABLES, 'kv']) {
      if (t === 'lists') continue
      expect(after[t], t).toEqual(before[t])
    }
    for (const l of after.lists) expect(l.updated_at).toBe(OLD)
    expect(await changeLog(db)).toEqual(logBefore)
    expect(await untouchedSchema(db)).toEqual(schemaBefore)

    expect(await db.all('PRAGMA foreign_key_check')).toEqual([])
    expect(await db.get('PRAGMA integrity_check')).toEqual({ integrity_check: 'ok' })
    expect(await db.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 })
  })

  it('ends with exactly the schema of a fresh v3 install (every name and SQL, triggers included)', async () => {
    const db = await v2Database()
    await runMigrations(db, UP_TO_V3)
    const fresh = await freshV3()
    expect(await schemaByName(db)).toEqual(await schemaByName(fresh))
    expect(await triggerSql(db, 'lists_au')).toBe(await triggerSql(fresh, 'lists_au'))
  })

  it('upgrades an on-disk v2 file across a close and reopen (as on the device)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'openslate-v3-'))
    try {
      const file = join(dir, 'openslate.db')
      const v2 = await v2Database(file)
      const before = await snapshotV2(v2)
      const logBefore = await changeLog(v2)
      untrack(v2)

      const reopened = track(openNodeDriver(file))
      expect(await userVersion(reopened)).toBe(2)
      expect(await runMigrations(reopened, UP_TO_V3)).toBe(3)
      untrack(reopened)

      const again = track(openNodeDriver(file))
      expect(await userVersion(again)).toBe(3)
      expect(await runMigrations(again, UP_TO_V3)).toBe(3) // idempotent
      const after = await snapshotV2(again)
      expect(after.lists).toEqual(before.lists.map((r) => ({ ...r, list_type: 'shopping' })))
      expect(after.list_items).toEqual(before.list_items)
      expect(after.pantry_items).toEqual(before.pantry_items)
      expect(after.events).toEqual(before.events)
      expect(await changeLog(again)).toEqual(logBefore)
      expect(await again.all('PRAGMA foreign_key_check')).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('upgrades straight from v1 through v2 to v3 as well', async () => {
    const d = track(openNodeDriver())
    await runMigrations(d, MIGRATIONS.filter((m) => m.v === 1))
    await d.exec(`
      INSERT INTO households (id, name) VALUES ('h1', 'Home');
      INSERT INTO lists (id, household_id, name) VALUES ('l1', 'h1', 'Groceries');
    `)
    expect(await runMigrations(d, UP_TO_V3)).toBe(3)
    expect(await d.get(`SELECT list_type FROM lists WHERE id = 'l1'`)).toEqual({ list_type: 'shopping' })
  })
})

// ---------------------------------------------------------------------------
// behaviour of the new column
// ---------------------------------------------------------------------------

describe('lists.list_type after the upgrade', () => {
  it('the regenerated lists guard covers list_type: a type change logs U and bumps updated_at', async () => {
    const db = await v2Database()
    await runMigrations(db, UP_TO_V3)
    const sql = await triggerSql(db, 'lists_au')
    for (const col of await columns(db, 'lists')) {
      expect(sql).toContain(`OLD."${col}"`)
      expect(sql).toContain(`NEW."${col}"`)
    }
    expect(sql).toContain('OLD."list_type"')

    await db.run(`DELETE FROM change_log`)
    await db.run(`UPDATE lists SET list_type = 'shopping' WHERE id = 'l1'`) // no-op
    expect(await db.all(`SELECT * FROM change_log`)).toEqual([])
    expect(await db.get(`SELECT updated_at FROM lists WHERE id = 'l1'`)).toEqual({ updated_at: OLD })

    await db.run(`UPDATE lists SET list_type = 'todo' WHERE id = 'l3'`)
    expect(await db.all(`SELECT table_name, row_id, op FROM change_log`)).toEqual([
      { table_name: 'lists', row_id: 'l3', op: 'U' },
    ])
    const l3 = await db.get<{ updated_at: string; list_type: string }>(`SELECT updated_at, list_type FROM lists WHERE id = 'l3'`)
    expect(l3).toMatchObject({ list_type: 'todo' })
    expect(l3!.updated_at).not.toBe(OLD)
  })

  it('a new list without a type is a shopping list; inserts and deletes are still logged', async () => {
    const db = await v2Database()
    await runMigrations(db, UP_TO_V3)
    const high = (await db.get<{ s: number }>('SELECT max(seq) AS s FROM change_log'))!.s
    await db.run(`INSERT INTO lists (id, household_id, name) VALUES ('n1', 'h1', 'New')`)
    await db.run(`INSERT INTO lists (id, household_id, name, list_type) VALUES ('n2', 'h1', 'Errands', 'other')`)
    expect(await db.all(`SELECT id, list_type FROM lists WHERE id IN ('n1', 'n2') ORDER BY id`)).toEqual([
      { id: 'n1', list_type: 'shopping' },
      { id: 'n2', list_type: 'other' },
    ])
    // Deleting a list still cascades to its items and logs both.
    await db.run(`DELETE FROM lists WHERE id = 'l1'`)
    expect(await db.get(`SELECT count(*) AS n FROM list_items WHERE list_id = 'l1'`)).toEqual({ n: 0 })
    const ops = await db.all(`SELECT table_name, row_id, op FROM change_log WHERE seq > ? ORDER BY seq`, [high])
    expect(ops).toEqual(
      expect.arrayContaining([
        { table_name: 'lists', row_id: 'n1', op: 'I' },
        { table_name: 'lists', row_id: 'n2', op: 'I' },
        { table_name: 'lists', row_id: 'l1', op: 'D' },
        { table_name: 'list_items', row_id: 'li1', op: 'D' },
      ])
    )
  })

  it('the CHECK rejects any other type, and NULL', async () => {
    const db = await freshV3()
    await db.exec(`INSERT INTO households (id, name) VALUES ('h1', 'Home')`)
    const ins = (id: string, type: string | null) =>
      db.run(`INSERT INTO lists (id, household_id, name, list_type) VALUES (?, 'h1', 'x', ?)`, [id, type])
    for (const bad of ['grocery', 'Shopping', 'TODO', 'to-do', '', ' shopping']) {
      await expect(ins(`x${bad}`, bad), bad).rejects.toThrow(/CHECK constraint failed: lists_list_type/)
    }
    await expect(ins('null', null)).rejects.toThrow(/NOT NULL/)
    await db.run(`INSERT INTO lists (id, household_id, name) VALUES ('ok', 'h1', 'x')`)
    await expect(db.run(`UPDATE lists SET list_type = 'chores' WHERE id = 'ok'`)).rejects.toThrow(/CHECK/)
    for (const good of ['shopping', 'todo', 'other']) await ins(good, good)
    expect(await db.get(`SELECT count(*) AS n FROM lists`)).toEqual({ n: 4 })
  })

  it('decodes list_type and the repos read and write it on an upgraded database', async () => {
    const db = await v2Database()
    // Every step: the repositories write the current schema's columns.
    await runMigrations(db)
    const repos = createRepos(db)
    const lists = await repos.lists.list('h1')
    expect(lists.map((l) => [l.id, l.list_type])).toEqual([
      ['l1', 'shopping'],
      ['l2', 'shopping'],
      ['l3', 'shopping'],
      ['l4', 'shopping'],
    ])
    const todo = await repos.lists.update('l3', { list_type: 'todo' })
    expect(todo).toMatchObject({ id: 'l3', name: 'Chores before guests', list_type: 'todo' })
    const created = await repos.lists.create({ household_id: 'h1', name: 'Gifts', list_type: 'other' })
    expect(created).toMatchObject({ list_type: 'other', sort_order: 4 })
    expect((await repos.lists.create({ household_id: 'h1', name: 'Plain' })).list_type).toBe('shopping')
    const withItems = await repos.lists.listWithItems('h1')
    expect(withItems.find((l) => l.id === 'l3')).toMatchObject({ list_type: 'todo', items: [{ id: 'li5' }, { id: 'li6' }] })
    const counted = await repos.lists.listWithCounts('h1')
    expect(counted.find((l) => l.id === 'l1')).toMatchObject({ list_type: 'shopping', item_count: 3, unchecked_count: 2 })
    expect(decodeRow('lists', { id: 'x', list_type: 'todo', is_default: 1 })).toEqual({ id: 'x', list_type: 'todo', is_default: true })
  })
})

// ---------------------------------------------------------------------------
// interrupted migration
// ---------------------------------------------------------------------------

describe('an interrupted v3 migration', () => {
  async function expectStillV2(db: Driver, before: Awaited<ReturnType<typeof snapshotV2>>, logBefore: unknown[], schema: unknown) {
    expect(await userVersion(db)).toBe(2)
    expect(await columns(db, 'lists')).not.toContain('list_type')
    expect(await schemaByName(db)).toEqual(schema)
    expect(await snapshotV2(db)).toEqual(before)
    expect(await changeLog(db)).toEqual(logBefore)
    expect(await db.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 })
  }

  it('rolls back a failure inside run (after the ADD COLUMN and trigger rebuild) and can be retried', async () => {
    const db = await v2Database()
    const before = await snapshotV2(db)
    const logBefore = await changeLog(db)
    const schema = await schemaByName(db)
    const failing: Migration = {
      ...V3_STEP,
      run: async (t) => {
        await V3_STEP.run!(t)
        await t.run(`UPDATE lists SET list_type = 'todo' WHERE id = 'l3'`)
        throw new Error('power cut')
      },
    }
    await expect(runMigrations(db, [...UP_TO_V2, failing])).rejects.toThrow('Migration v3 (list_types) failed: power cut')
    await expectStillV2(db, before, logBefore, schema)

    expect(await runMigrations(db, UP_TO_V3)).toBe(3)
    expect(await changeLog(db)).toEqual(logBefore)
    expect((await snapshotV2(db)).lists).toEqual(before.lists.map((r) => ({ ...r, list_type: 'shopping' })))
  })

  it('rolls back a failure in the SQL after the ADD COLUMN', async () => {
    const db = await v2Database()
    const before = await snapshotV2(db)
    const logBefore = await changeLog(db)
    const schema = await schemaByName(db)
    const failing: Migration = { ...V3_STEP, sql: `${V3_STEP.sql}\nSELECT * FROM no_such_table;` }
    await expect(runMigrations(db, [...UP_TO_V2, failing])).rejects.toThrow(/no_such_table/)
    await expectStillV2(db, before, logBefore, schema)
  })
})
