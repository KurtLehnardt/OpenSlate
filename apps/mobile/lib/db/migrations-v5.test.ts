/**
 * Schema v5 (albums, media): above all, the upgrade of existing databases.
 * Real iPads hold v4 data (and possibly v1, v2 or v3 data, on a device that
 * skipped updates), so each upgrade starts from the SHIPPED schema of that
 * version (testing/vN-schema.json), not from the current code's steps.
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
  V4_SCHEMA,
  V5_SCHEMA,
  buildShippedV1,
  buildShippedV2,
  buildShippedV3,
  buildShippedV4,
  schemaObjects,
  sha256,
} from './testing/v1-fixture'

// lib/utils imports the React Native polyfill (Flow source); Node has crypto already.
vi.mock('react-native-get-random-values', () => ({}))

const UP_TO_V4 = MIGRATIONS.filter((m) => m.v <= 4)
// Pinned to the steps this file tests: later steps have their own files.
const UP_TO_V5 = MIGRATIONS.filter((m) => m.v <= 5)
const V5_STEP = MIGRATIONS.find((m) => m.v === 5)!

/** Every table that existed at v4. */
const V4_TABLES = [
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
const tableExists = async (d: Driver, name: string) =>
  !!(await d.get(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`, [name]))
/** The V4_TABLES a database already has (a v1 database has no pantry or join tables). */
async function tablesOf(d: Driver): Promise<string[]> {
  const out: string[] = []
  for (const t of V4_TABLES) if (await tableExists(d, t)) out.push(t)
  return out
}

/** Every row of every given table (and the kv rows), ordered by key. */
async function snapshot(d: Driver, tables: readonly string[]): Promise<Record<string, Record<string, unknown>[]>> {
  const out: Record<string, Record<string, unknown>[]> = {}
  for (const t of tables) out[t] = await d.all(`SELECT * FROM "${t}" ORDER BY id`)
  out.kv = await d.all('SELECT key, value FROM kv ORDER BY key')
  return out
}

async function schemaByName(d: Driver) {
  return d.all<{ type: string; name: string; tbl_name: string; sql: string | null }>(
    `SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name`
  )
}

/** A realistic household in plain SQL every version since v1 accepts. */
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
    INSERT INTO tasks (id, household_id, assigned_member_id, title, star_value, recurrence) VALUES
      ('t1', 'h1', 'm2', 'Dishes', 3, 'daily'),
      ('t2', 'h1', NULL, 'Unassigned', 1, NULL);
    INSERT INTO task_completions (id, task_id, member_id, stars_earned) VALUES ('c1', 't1', 'm2', 3), ('c2', NULL, 'm2', 5);
    INSERT INTO lists (id, household_id, name, is_default) VALUES ('l1', 'h1', 'Groceries', 1);
    INSERT INTO list_items (id, list_id, text, checked) VALUES ('li1', 'l1', 'Milk', 1);
    INSERT INTO recipes (id, household_id, title, tags) VALUES ('r1', 'h1', 'Tacos', '["dinner"]');
    INSERT INTO meals (id, household_id, date, meal_type, title, recipe_id) VALUES ('ml1', 'h1', '2026-12-06', 'dinner', 'Tacos', 'r1');
    INSERT INTO rewards (id, household_id, title, star_cost, image_url) VALUES ('rw1', 'h1', 'Ice cream', 5, 'file:abc.jpg');
    INSERT INTO reward_redemptions (id, reward_id, member_id, stars_spent, status, approved_by) VALUES ('rd1', 'rw1', 'm2', 5, 'approved', 'm1');
    INSERT INTO notification_prefs (id, event_reminder_minutes) VALUES ('device', 30);
    INSERT INTO kv (key, value) VALUES ('onboarding_complete', '1'), ('current_member_id', 'm1');
  `)
}

/** A database at exactly the shipped v4 schema, populated like a real device (meal links, list types, pantry, several members). */
async function v4Database(location?: string): Promise<TestDb> {
  const d = track(openNodeDriver(location))
  await buildShippedV4(d)
  expect(await userVersion(d)).toBe(4)
  expect(await tableExists(d, 'albums')).toBe(false)
  await seedCommon(d)
  await d.exec(`
    INSERT INTO lists (id, household_id, name, list_type) VALUES ('l2', 'h1', 'Chores', 'todo');
    INSERT INTO events (id, household_id, title, start_time, meal_id) VALUES ('em1', 'h1', 'Tacos', '2026-12-06T18:00:00', 'ml1');
    INSERT INTO pantry_items (id, household_id, name, name_key, quantity) VALUES ('p1', 'h1', 'Rice', 'rice', '1/2');
    INSERT INTO event_members (id, event_id, member_id) VALUES ('j1', 'e1', 'm2'), ('j2', 'e1', 'm1'), ('j3', 'e2', 'm1');
    INSERT INTO task_members (id, task_id, member_id) VALUES ('j4', 't1', 'm2'), ('j5', 't1', 'm3');
  `)
  for (const t of V4_TABLES) await d.run(`UPDATE "${t}" SET updated_at = ?`, [OLD])
  // Pending sync work, like a real device would have.
  await d.run(`DELETE FROM change_log WHERE seq % 3 = 0`)
  return d
}

const freshV5 = async () => {
  const d = track(openNodeDriver())
  await runMigrations(d, UP_TO_V5)
  return d
}

/** Checks every upgraded database must pass. */
async function expectHealthyV5(d: Driver): Promise<void> {
  expect(await userVersion(d)).toBe(5)
  expect(await d.all('PRAGMA foreign_key_check')).toEqual([])
  expect(await d.get('PRAGMA integrity_check')).toEqual({ integrity_check: 'ok' })
  expect(await d.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 })
  expect(await d.get('SELECT (SELECT count(*) FROM albums) + (SELECT count(*) FROM media) AS n')).toEqual({ n: 0 })
}

// ---------------------------------------------------------------------------
// golden schemas
// ---------------------------------------------------------------------------

describe('v5 golden schema', () => {
  const strip = (objs: { type: string; name: string; tbl_name: string; sha256: string | null }[]) =>
    objs.map(({ type, name, tbl_name, sha256: h }) => ({ type, name, tbl_name, sha256: h }))

  it('the fixture is self-consistent (each sha256 matches its SQL)', () => {
    expect(V5_SCHEMA.userVersion).toBe(5)
    for (const o of V5_SCHEMA.objects) expect(o.sha256, o.name).toBe(o.sql === null ? null : sha256(o.sql))
  })

  it("the current code's steps up to v4 still produce exactly the shipped v4 sqlite_master", async () => {
    const d = track(openNodeDriver())
    expect(await runMigrations(d, UP_TO_V4)).toBe(4)
    expect(strip(await schemaObjects(d))).toEqual(strip(V4_SCHEMA.objects))
  })

  it('a fresh install produces exactly the v5 golden sqlite_master', async () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(5)
    expect(V5_STEP.name).toBe('photos')
    expect(V5_STEP.fkOff).toBeUndefined()
    const d = await freshV5()
    expect(strip(await schemaObjects(d))).toEqual(strip(V5_SCHEMA.objects))
  })

  it('v5 only adds objects: every v4 object is unchanged, the new ones are the two tables, indexes and triggers', () => {
    const byName = (f: typeof V4_SCHEMA) => new Map(f.objects.map((o) => [`${o.type}:${o.name}`, o.sha256]))
    const v4 = byName(V4_SCHEMA)
    const v5 = byName(V5_SCHEMA)
    for (const [k, h] of v4) expect(v5.get(k), k).toBe(h)
    const added = [...v5.keys()].filter((k) => !v4.has(k)).sort()
    expect(added).toEqual(
      [
        'index:albums_cover',
        'index:albums_household',
        'index:media_album',
        'index:media_file_name',
        'index:media_household_taken',
        'index:sqlite_autoindex_albums_1',
        'index:sqlite_autoindex_media_1',
        'table:albums',
        'table:media',
        'trigger:albums_ad',
        'trigger:albums_ai',
        'trigger:albums_au',
        'trigger:media_ad',
        'trigger:media_ai',
        'trigger:media_au',
      ].sort()
    )
  })

  it('has the columns and ON DELETE rules of the design', async () => {
    const d = await freshV5()
    expect(await columns(d, 'albums')).toEqual([
      'id', 'household_id', 'title', 'is_screensaver', 'sort_order', 'cover_media_id', 'created_at', 'updated_at',
    ])
    expect(await columns(d, 'media')).toEqual([
      'id', 'household_id', 'album_id', 'type', 'file_name', 'width', 'height', 'duration_seconds', 'taken_at',
      'caption', 'sort_order', 'created_at', 'updated_at',
    ])
    const fks = async (t: string) =>
      (await d.all<{ table: string; from: string; on_delete: string }>(`PRAGMA foreign_key_list(${t})`))
        .map(({ table, from, on_delete }) => ({ table, from, on_delete }))
        .sort((a, b) => a.from.localeCompare(b.from))
    expect(await fks('albums')).toEqual([
      { table: 'media', from: 'cover_media_id', on_delete: 'SET NULL' },
      { table: 'households', from: 'household_id', on_delete: 'CASCADE' },
    ])
    expect(await fks('media')).toEqual([
      { table: 'albums', from: 'album_id', on_delete: 'SET NULL' },
      { table: 'households', from: 'household_id', on_delete: 'CASCADE' },
    ])
  })
})

// ---------------------------------------------------------------------------
// upgrades from every shipped version
// ---------------------------------------------------------------------------

describe('upgrading a populated v4 database to v5', () => {
  it('keeps every row, logs nothing, touches no timestamp and leaves every v4 object as it was', async () => {
    const db = await v4Database()
    const before = await snapshot(db, V4_TABLES)
    const logBefore = await changeLog(db)
    const schemaBefore = await schemaByName(db)
    expect(logBefore.length).toBeGreaterThan(10)

    expect(await runMigrations(db, UP_TO_V5)).toBe(5)
    await expectHealthyV5(db)

    expect(await snapshot(db, V4_TABLES)).toEqual(before)
    for (const t of V4_TABLES) {
      for (const r of (await snapshot(db, [t]))[t]) expect(r.updated_at, t).toBe(OLD)
    }
    expect(await changeLog(db)).toEqual(logBefore)
    const after = await schemaByName(db)
    for (const o of schemaBefore) expect(after).toContainEqual(o)
  })

  it('ends with exactly the schema of a fresh v5 install (every name and SQL, triggers included)', async () => {
    const db = await v4Database()
    await runMigrations(db, UP_TO_V5)
    expect(await schemaByName(db)).toEqual(await schemaByName(await freshV5()))
  })

  it('upgrades an on-disk v4 file across a close and reopen (as on the device)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'openslate-v5-'))
    try {
      const file = join(dir, 'openslate.db')
      const v4 = await v4Database(file)
      const before = await snapshot(v4, V4_TABLES)
      const logBefore = await changeLog(v4)
      untrack(v4)

      const reopened = track(openNodeDriver(file))
      expect(await userVersion(reopened)).toBe(4)
      expect(await runMigrations(reopened, UP_TO_V5)).toBe(5)
      untrack(reopened)

      const again = track(openNodeDriver(file))
      expect(await runMigrations(again, UP_TO_V5)).toBe(5) // idempotent
      await expectHealthyV5(again)
      expect(await snapshot(again, V4_TABLES)).toEqual(before)
      expect(await changeLog(again)).toEqual(logBefore)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('upgrading older shipped databases straight to v5', () => {
  for (const [label, build] of [
    ['v1', buildShippedV1],
    ['v2', buildShippedV2],
    ['v3', buildShippedV3],
  ] as const) {
    it(`a populated shipped ${label} database reaches v5 with every row kept`, async () => {
      const d = track(openNodeDriver())
      await build(d)
      await seedCommon(d)
      const tables = await tablesOf(d)
      const before = await snapshot(d, tables)
      const logBefore = await changeLog(d)

      expect(await runMigrations(d, UP_TO_V5)).toBe(5)
      await expectHealthyV5(d)
      // Later steps only add columns with defaults (meal_id v2, list_type v3).
      const strip = (rows: Record<string, unknown>[]) =>
        rows.map((r) => {
          const { meal_id: _m, list_type: _l, ...rest } = r
          return rest
        })
      const after = await snapshot(d, tables)
      for (const t of [...tables, 'kv']) expect(strip(after[t]), t).toEqual(strip(before[t]))
      expect(await changeLog(d)).toEqual(logBefore)
      // The v4 back-fill ran on the way (see migrations-v4.test.ts).
      expect(await d.all(`SELECT event_id, member_id FROM event_members ORDER BY event_id`)).toEqual([
        { event_id: 'e1', member_id: 'm2' },
        { event_id: 'e2', member_id: 'm1' },
      ])
      expect(await schemaByName(d)).toEqual(await schemaByName(await freshV5()))
    })
  }

  it('an empty v4 database (onboarding not finished) upgrades with empty photo tables', async () => {
    const d = track(openNodeDriver())
    await buildShippedV4(d)
    expect(await runMigrations(d, UP_TO_V5)).toBe(5)
    await expectHealthyV5(d)
  })
})

// ---------------------------------------------------------------------------
// interrupted migration
// ---------------------------------------------------------------------------

describe('an interrupted v5 migration', () => {
  async function expectStillV4(db: Driver, before: unknown, logBefore: unknown[], schema: unknown) {
    expect(await userVersion(db)).toBe(4)
    expect(await tableExists(db, 'albums')).toBe(false)
    expect(await tableExists(db, 'media')).toBe(false)
    expect(await schemaByName(db)).toEqual(schema)
    expect(await snapshot(db, V4_TABLES)).toEqual(before)
    expect(await changeLog(db)).toEqual(logBefore)
    expect(await db.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 })
  }

  it('rolls back a crash after the tables and triggers, then succeeds on the next launch', async () => {
    const db = await v4Database()
    const before = await snapshot(db, V4_TABLES)
    const logBefore = await changeLog(db)
    const schema = await schemaByName(db)
    const failing: Migration = {
      ...V5_STEP,
      run: async (t) => {
        await V5_STEP.run!(t)
        // Writes that would be logged, then the app dies.
        await t.run(`INSERT INTO albums (id, household_id, title) VALUES ('a1', 'h1', 'Half')`)
        await t.run(`INSERT INTO media (id, household_id, album_id, file_name) VALUES ('x1', 'h1', 'a1', 'x.jpg')`)
        await t.run(`UPDATE events SET title = 'changed' WHERE id = 'e1'`)
        throw new Error('power cut')
      },
    }
    await expect(runMigrations(db, [...UP_TO_V4, failing])).rejects.toThrow('Migration v5 (photos) failed: power cut')
    await expectStillV4(db, before, logBefore, schema)

    expect(await runMigrations(db, UP_TO_V5)).toBe(5)
    await expectHealthyV5(db)
    expect(await snapshot(db, V4_TABLES)).toEqual(before)
    expect(await changeLog(db)).toEqual(logBefore)
  })

  it('rolls back a failure in the SQL after the first CREATE TABLE', async () => {
    const db = await v4Database()
    const before = await snapshot(db, V4_TABLES)
    const logBefore = await changeLog(db)
    const schema = await schemaByName(db)
    const failing: Migration = { ...V5_STEP, sql: `${V5_STEP.sql}\nSELECT * FROM no_such_table;` }
    await expect(runMigrations(db, [...UP_TO_V4, failing])).rejects.toThrow(/no_such_table/)
    await expectStillV4(db, before, logBefore, schema)
  })
})

// ---------------------------------------------------------------------------
// behaviour of the new tables
// ---------------------------------------------------------------------------

describe('the v5 tables', () => {
  async function photosDb() {
    const db = await v4Database()
    await runMigrations(db, UP_TO_V5)
    await db.exec(`
      INSERT INTO albums (id, household_id, title, is_screensaver) VALUES ('a1', 'h1', 'Summer', 1), ('a2', 'h1', 'Winter', 0);
      INSERT INTO media (id, household_id, album_id, type, file_name, width, height, taken_at) VALUES
        ('x1', 'h1', 'a1', 'photo', 'x1.jpg', 4032, 3024, '2026-07-04T16:00:00.000Z'),
        ('x2', 'h1', 'a1', 'photo', 'x2.heic', 3024, 4032, NULL),
        ('x3', 'h1', NULL, 'video', 'x3.mov', 1920, 1080, NULL);
      UPDATE albums SET cover_media_id = 'x2' WHERE id = 'a1';
      DELETE FROM change_log;
    `)
    return db
  }

  it('log I, U and D, bump updated_at, guard every column, and log nothing for a no-op update', async () => {
    const db = await photosDb()
    for (const table of ['albums', 'media']) {
      const sql = (await db.get<{ sql: string }>(`SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?`, [`${table}_au`]))!.sql
      for (const col of await columns(db, table)) {
        expect(sql).toContain(`OLD."${col}"`)
        expect(sql).toContain(`NEW."${col}"`)
      }
    }
    await db.run(`UPDATE media SET updated_at = ? WHERE id = 'x1'`, [OLD])
    await db.run('DELETE FROM change_log')
    await db.run(`UPDATE media SET caption = caption WHERE id = 'x1'`) // no-op
    expect(await changeLog(db)).toEqual([])
    expect(await db.get(`SELECT updated_at FROM media WHERE id = 'x1'`)).toEqual({ updated_at: OLD })

    await db.run(`UPDATE media SET caption = 'Fireworks' WHERE id = 'x1'`)
    expect((await db.get<{ updated_at: string }>(`SELECT updated_at FROM media WHERE id = 'x1'`))!.updated_at).not.toBe(OLD)
    await db.run(`INSERT INTO albums (id, household_id, title) VALUES ('a3', 'h1', 'New')`)
    await db.run(`DELETE FROM albums WHERE id = 'a3'`)
    expect(await db.all('SELECT table_name, row_id, op FROM change_log ORDER BY seq')).toEqual([
      { table_name: 'media', row_id: 'x1', op: 'U' },
      { table_name: 'albums', row_id: 'a3', op: 'I' },
      { table_name: 'albums', row_id: 'a3', op: 'D' },
    ])
  })

  it('cascade: deleting an album keeps its items in no album (logged U)', async () => {
    const db = await photosDb()
    await db.run(`DELETE FROM albums WHERE id = 'a1'`)
    expect(await db.all(`SELECT id, album_id FROM media ORDER BY id`)).toEqual([
      { id: 'x1', album_id: null },
      { id: 'x2', album_id: null },
      { id: 'x3', album_id: null },
    ])
    expect(await db.all('SELECT table_name, row_id, op FROM change_log ORDER BY seq')).toEqual(
      expect.arrayContaining([
        { table_name: 'albums', row_id: 'a1', op: 'D' },
        { table_name: 'media', row_id: 'x1', op: 'U' },
        { table_name: 'media', row_id: 'x2', op: 'U' },
      ])
    )
  })

  it('cascade: deleting the cover item clears the cover (logged U on the album)', async () => {
    const db = await photosDb()
    await db.run(`DELETE FROM media WHERE id = 'x2'`)
    expect(await db.get(`SELECT cover_media_id FROM albums WHERE id = 'a1'`)).toEqual({ cover_media_id: null })
    expect(await db.all('SELECT table_name, row_id, op FROM change_log ORDER BY seq')).toEqual(
      expect.arrayContaining([
        { table_name: 'media', row_id: 'x2', op: 'D' },
        { table_name: 'albums', row_id: 'a1', op: 'U' },
      ])
    )
  })

  it('cascade: deleting the household removes every album and item, logged as D', async () => {
    const db = await photosDb()
    await db.run(`DELETE FROM households WHERE id = 'h1'`)
    expect(await db.get('SELECT (SELECT count(*) FROM albums) + (SELECT count(*) FROM media) AS n')).toEqual({ n: 0 })
    const ops = await db.all<{ table_name: string; row_id: string; op: string }>(
      `SELECT table_name, row_id, op FROM change_log WHERE table_name IN ('albums', 'media') AND op = 'D' ORDER BY row_id`
    )
    expect(ops.map((o) => o.row_id)).toEqual(['a1', 'a2', 'x1', 'x2', 'x3'])
    expect(await db.all('PRAGMA foreign_key_check')).toEqual([])
  })

  it('rejects a bad type, file name, size, duration or date, a shared file, and broken references', async () => {
    const db = await photosDb()
    const insert = (cols: string, vals: string) => db.run(`INSERT INTO media (id, household_id, ${cols}) VALUES ('n', 'h1', ${vals})`)
    await expect(insert('file_name, type', `'n.jpg', 'audio'`)).rejects.toThrow(/CHECK/)
    for (const bad of ['../n.jpg', 'a/n.jpg', 'a\\n.jpg', '.n.jpg', 'n..jpg', 'n .jpg', '']) {
      await expect(insert('file_name', `'${bad}'`), bad).rejects.toThrow(/CHECK/)
    }
    await expect(insert('file_name', 'NULL')).rejects.toThrow(/NOT NULL/)
    await expect(insert('file_name, width', `'n.jpg', 0`)).rejects.toThrow(/CHECK/)
    await expect(insert('file_name, height', `'n.jpg', -1`)).rejects.toThrow(/CHECK/)
    await expect(insert('file_name, duration_seconds', `'n.jpg', 5`)).rejects.toThrow(/CHECK/) // a photo has no duration
    await expect(insert('file_name, type, duration_seconds', `'n.mov', 'video', -1`)).rejects.toThrow(/CHECK/)
    await expect(insert('file_name, taken_at', `'n.jpg', '2026-07-04'`)).rejects.toThrow(/CHECK/)
    await expect(insert('file_name', `'x1.jpg'`)).rejects.toThrow(/UNIQUE/)
    // One file on a case-insensitive file system.
    await expect(insert('file_name', `'X1.JPG'`)).rejects.toThrow(/UNIQUE/)
    await expect(insert('file_name, album_id', `'n.jpg', 'nope'`)).rejects.toThrow(/FOREIGN KEY/)
    await expect(db.run(`UPDATE albums SET cover_media_id = 'nope' WHERE id = 'a1'`)).rejects.toThrow(/FOREIGN KEY/)
    await expect(db.run(`INSERT INTO albums (id, household_id, title) VALUES ('n', 'nope', 'X')`)).rejects.toThrow(/FOREIGN KEY/)
    await expect(db.run(`INSERT INTO albums (id, household_id, title, is_screensaver) VALUES ('n', 'h1', 'X', 2)`)).rejects.toThrow(/CHECK/)
    await insert('file_name, type, duration_seconds', `'n.mov', 'video', 0`)
  })
})
