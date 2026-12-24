/**
 * Schema v10 (household sync bookkeeping: sync_records, sync_quarantine;
 * docs/specs/household-sync.md 14.1). Above all, the upgrade of existing
 * databases: real iPads hold v9 data (and possibly older), so each upgrade
 * starts from the SHIPPED schema of that version (testing/vN-schema.json), not
 * from the current code's steps. Also the backup side of v10: a v9 database
 * backs up, upgrades and restores to the same data, a backup never carries the
 * sync tables or keys, and Erase all data clears them. Everything runs real SQL
 * on node:sqlite with the device's pragmas.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Driver } from './driver'
import { MIGRATIONS, SCHEMA_VERSION, runMigrations, type Migration } from './migrations'
import { openNodeDriver } from './testing/node-driver'
import {
  V9_SCHEMA,
  V10_SCHEMA,
  buildShippedV1,
  buildShippedV4,
  buildShippedV5,
  buildShippedV7,
  buildShippedV8,
  buildShippedV9,
  schemaObjects,
  sha256,
} from './testing/v1-fixture'

vi.mock('react-native-get-random-values', () => ({}))
// This file is about the v10 build, backups included: the steps, the schema
// version and the synced tables are cut back to v10, so the backup code reads
// and writes the v10 tables (v11 added meal_series; migrations-v11.test.ts and
// backup-v11.test.ts cover it; v12 added sync_files, migrations-v12.test.ts).
vi.mock('./migrations', async (importOriginal) => {
  const real = await importOriginal<typeof import('./migrations')>()
  return {
    ...real,
    MIGRATIONS: real.MIGRATIONS.filter((m) => m.v <= 10),
    SCHEMA_VERSION: 10,
    SYNCED_TABLES: real.SYNCED_TABLES.filter((t) => t !== 'meal_series'),
    SYNC_DEVICE_TABLES: real.SYNC_DEVICE_TABLES.filter((t) => t !== 'sync_files'),
  }
})
const secure = new Map<string, string>()
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async (k: string) => void secure.delete(k),
  getItemAsync: async (k: string) => secure.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void secure.set(k, v),
}))

const { exportJson, importBackup, eraseAll, BACKUP_UPGRADES, DEVICE_ONLY_TABLES, BACKUP_KV_KEYS } = await import('./backup')

const UP_TO_V9 = MIGRATIONS.filter((m) => m.v <= 9)
const UP_TO_V10 = MIGRATIONS.filter((m) => m.v <= 10)
const V10_STEP = MIGRATIONS.find((m) => m.v === 10)!

/** Every table with an id column at v9. */
const V9_TABLES = [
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
  secure.clear()
})

const userVersion = async (d: Driver) => (await d.get<{ user_version: number }>('PRAGMA user_version'))!.user_version
const changeLog = (d: Driver) => d.all<Record<string, unknown>>('SELECT * FROM change_log ORDER BY seq')
const tableExists = async (d: Driver, name: string) =>
  !!(await d.get(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`, [name]))
async function tablesOf(d: Driver): Promise<string[]> {
  const out: string[] = []
  for (const t of V9_TABLES) if (await tableExists(d, t)) out.push(t)
  return out
}

async function snapshot(d: Driver, tables: readonly string[]): Promise<Record<string, Record<string, unknown>[]>> {
  const out: Record<string, Record<string, unknown>[]> = {}
  for (const t of tables) out[t] = await d.all(`SELECT * FROM "${t}" ORDER BY id`)
  out.kv = await d.all('SELECT key, value FROM kv ORDER BY key')
  out.ics_feed_cache = (await tableExists(d, 'ics_feed_cache')) ? await d.all('SELECT * FROM ics_feed_cache ORDER BY subscription_id') : []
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
    INSERT INTO members (id, household_id, name, role, color, sort_order) VALUES
      ('m1', 'h1', 'Mom', 'admin', '#f00', 0), ('m2', 'h1', 'Bo', 'child', '#0f0', 1);
    INSERT INTO members (id, household_id, name, role, color, sort_order, deleted_at) VALUES
      ('m3', 'h1', 'Old', 'member', '#00f', 2, '2026-11-01T00:00:00.000Z');
    INSERT INTO events (id, household_id, member_id, title, start_time) VALUES ('e1', 'h1', 'm2', 'Soccer', '2026-12-01T17:00:00');
    INSERT INTO tasks (id, household_id, assigned_member_id, title, star_value) VALUES
      ('t1', 'h1', 'm2', 'Dishes', 3), ('t2', 'h1', NULL, 'Trash', 1);
    INSERT INTO task_completions (id, task_id, member_id, completed_at, stars_earned) VALUES
      ('c1', 't1', 'm2', '2026-12-01T08:00:00.000Z', 3),
      ('c2', 't1', 'm1', '2026-12-02T08:00:00.000Z', 3);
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

/** A database at exactly the v9 schema, populated like a real device. */
async function v9Database(location?: string): Promise<TestDb> {
  const d = track(openNodeDriver(location))
  await buildShippedV9(d)
  expect(await userVersion(d)).toBe(9)
  expect(await tableExists(d, 'sync_records')).toBe(false)
  await seedCommon(d)
  await d.exec(`
    UPDATE recipes SET source_url = 'https://chili.example.com/' WHERE id = 'r1';
    UPDATE task_completions SET completed_by = 'm1' WHERE id = 'c1';
    UPDATE tasks SET recurrence = 'weekly', time_block = 'morning', due_date = '2026-12-01' WHERE id = 't1';
    INSERT INTO task_completions (id, task_id, member_id, stars_earned, status) VALUES ('s1', 't2', 'm2', 0, 'skipped');
    INSERT INTO pantry_items (id, household_id, name, name_key) VALUES ('p1', 'h1', 'Rice', 'rice');
    INSERT INTO event_members (id, event_id, member_id) VALUES ('j1', 'e1', 'm2');
    INSERT INTO task_members (id, task_id, member_id) VALUES ('j2', 't1', 'm2');
    INSERT INTO albums (id, household_id, title) VALUES ('a1', 'h1', 'Summer');
    INSERT INTO media (id, household_id, album_id, file_name, caption) VALUES ('x1', 'h1', 'a1', 'x1.jpg', 'Beach');
    INSERT INTO ics_subscriptions (id, household_id, url, name, color) VALUES ('s1', 'h1', 'https://cal.example.com/feed.ics', 'School', '#336699');
    INSERT INTO ics_feed_cache (subscription_id, last_error) VALUES ('s1', 'offline');
    INSERT INTO kv (key, value) VALUES ('time_format', '24h'), ('theme_mode', 'dark');
  `)
  for (const t of V9_TABLES) await d.run(`UPDATE "${t}" SET updated_at = ?`, [OLD])
  await d.run(`DELETE FROM change_log WHERE seq % 3 = 0`)
  return d
}

const freshV10 = async () => {
  const d = track(openNodeDriver())
  await runMigrations(d, UP_TO_V10)
  return d
}

async function expectHealthyV10(d: Driver): Promise<void> {
  expect(await userVersion(d)).toBe(10)
  expect(await d.all('PRAGMA foreign_key_check')).toEqual([])
  expect(await d.get('PRAGMA integrity_check')).toEqual({ integrity_check: 'ok' })
  expect(await d.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 })
}

// ---------------------------------------------------------------------------
// golden schemas
// ---------------------------------------------------------------------------

describe('v10 golden schema', () => {
  const strip = (objs: { type: string; name: string; tbl_name: string; sha256: string | null }[]) =>
    objs.map(({ type, name, tbl_name, sha256: h }) => ({ type, name, tbl_name, sha256: h }))

  it('the fixture is self-consistent (each sha256 matches its SQL)', () => {
    expect(V10_SCHEMA.userVersion).toBe(10)
    for (const o of V10_SCHEMA.objects) expect(o.sha256, o.name).toBe(o.sql === null ? null : sha256(o.sql))
  })

  it("the current code's steps up to v9 still produce exactly the v9 sqlite_master", async () => {
    const d = track(openNodeDriver())
    expect(await runMigrations(d, UP_TO_V9)).toBe(9)
    expect(strip(await schemaObjects(d))).toEqual(strip(V9_SCHEMA.objects))
  })

  it('a fresh install produces exactly the v10 golden sqlite_master', async () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(10)
    expect(V10_STEP.name).toBe('household_sync')
    expect(V10_STEP.fkOff).toBeUndefined()
    // No run step: v10 regenerates no trigger and back-fills nothing.
    expect(V10_STEP.run).toBeUndefined()
    const d = await freshV10()
    expect(strip(await schemaObjects(d))).toEqual(strip(V10_SCHEMA.objects))
  })

  it('v10 adds exactly the two sync tables and the tombstone index, and changes nothing else', () => {
    const byName = (f: typeof V9_SCHEMA) => new Map(f.objects.map((o) => [`${o.type}:${o.name}`, o.sha256]))
    const v9 = byName(V9_SCHEMA)
    const v10 = byName(V10_SCHEMA)
    expect([...v10.keys()].filter((k) => !v9.has(k)).sort()).toEqual([
      'index:sync_records_tombstones',
      'table:sync_quarantine',
      'table:sync_records',
    ])
    expect([...v9.keys()].filter((k) => !v10.has(k))).toEqual([])
    expect([...v9.keys()].filter((k) => v10.get(k) !== v9.get(k))).toEqual([])
  })

  it('the sync tables are device-only: no trigger, no change_log entry, no touch', async () => {
    const d = await freshV10()
    const triggers = await d.all<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name IN ('sync_records', 'sync_quarantine')`
    )
    expect(triggers).toEqual([])
    await d.run(
      `INSERT INTO sync_records (table_name, row_id, change_tag, system_fields, stamp) VALUES ('lists', 'l1', 'tag1', 'sf', '2026-12-01T00:00:00.000Z|dev')`
    )
    await d.run(
      `INSERT INTO sync_quarantine (record_name, table_name, row_id, reason, shape, stamp, change_tag, system_fields, data, first_seen_at)
       VALUES ('lists:l2', 'lists', 'l2', 'invalid', 1, '2026-12-01T00:00:00.000Z|dev', 't', 'sf', '{}', '2026-12-01T00:00:00.000Z')`
    )
    await d.run(`UPDATE sync_records SET change_tag = 'tag2' WHERE row_id = 'l1'`)
    await d.run(`DELETE FROM sync_quarantine`)
    expect(await changeLog(d)).toEqual([])
  })
})

describe('the v10 constraints', () => {
  const insertRecord = (d: Driver, cols: Record<string, string | number | null>) => {
    const names = Object.keys(cols)
    return d.run(`INSERT INTO sync_records (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, Object.values(cols))
  }
  const live = { table_name: 'lists', row_id: 'l1', change_tag: 't1', system_fields: 'sf', stamp: '2026-12-01T10:00:00.000Z|dev-a' }

  it('accepts a live record and a tombstone', async () => {
    const d = await freshV10()
    await insertRecord(d, live)
    await insertRecord(d, { table_name: 'lists', row_id: 'l2', stamp: '2026-12-01T10:00:00.000Z|dev-a', deleted: 1, deleted_at: '2026-12-02T00:00:00.000Z' })
    // A tombstone may keep the record's last change tag and system fields.
    await insertRecord(d, { ...live, row_id: 'l3', deleted: 1, deleted_at: '2026-12-02T00:00:00.000Z' })
    expect((await d.get<{ n: number }>('SELECT count(*) AS n FROM sync_records'))!.n).toBe(3)
  })

  it.each([
    ['a stamp without a time', { ...live, stamp: 'dev-a' }],
    ['a stamp without a device', { ...live, stamp: '2026-12-01T10:00:00.000Z' }],
    ['a live record without a change tag', { ...live, change_tag: null }],
    ['a live record without system fields', { ...live, system_fields: null }],
    ['a live record with a deletion time', { ...live, deleted_at: '2026-12-02T00:00:00.000Z' }],
    ['a tombstone without a deletion time', { ...live, deleted: 1 }],
    ['deleted other than 0 or 1', { ...live, deleted: 2 }],
  ])('sync_records refuses %s', async (_label, cols) => {
    const d = await freshV10()
    await expect(insertRecord(d, cols as Record<string, string | number | null>)).rejects.toThrow(/CHECK|NOT NULL/)
  })

  it('sync_records has one entry per row; sync_quarantine one per record name, with a known reason', async () => {
    const d = await freshV10()
    await insertRecord(d, live)
    await expect(insertRecord(d, live)).rejects.toThrow(/UNIQUE|PRIMARY KEY/)
    const q = (reason: string, name = 'lists:l9') =>
      d.run(
        `INSERT INTO sync_quarantine (record_name, table_name, row_id, reason, shape, stamp, change_tag, system_fields, data, first_seen_at)
         VALUES (?, 'lists', 'l9', ?, 1, 's', 't', 'sf', '{}', 'now')`,
        [name, reason]
      )
    await expect(q('broken')).rejects.toThrow(/CHECK/)
    await q('parent_unknown')
    await expect(q('invalid')).rejects.toThrow(/UNIQUE|PRIMARY KEY/)
  })
})

// ---------------------------------------------------------------------------
// upgrades
// ---------------------------------------------------------------------------

describe('upgrading a populated v9 database to v10', () => {
  it('keeps every row, count, kv key and change_log entry, and touches no timestamp', async () => {
    const db = await v9Database()
    const before = await snapshot(db, V9_TABLES)
    const logBefore = await changeLog(db)
    expect(logBefore.length).toBeGreaterThan(5)

    expect(await runMigrations(db, UP_TO_V10)).toBe(10)
    await expectHealthyV10(db)

    expect(await snapshot(db, V9_TABLES)).toEqual(before)
    for (const t of V9_TABLES) for (const r of (await snapshot(db, [t]))[t]) expect(r.updated_at, t).toBe(OLD)
    expect(await changeLog(db)).toEqual(logBefore)
    expect(await db.all('SELECT * FROM sync_records')).toEqual([])
    expect(await db.all('SELECT * FROM sync_quarantine')).toEqual([])
  })

  it('ends with exactly the schema of a fresh v10 install (every name and SQL, triggers included)', async () => {
    const db = await v9Database()
    await runMigrations(db, UP_TO_V10)
    expect(await schemaByName(db)).toEqual(await schemaByName(await freshV10()))
  })

  it('upgrades an on-disk v9 file across a close and reopen (as on the device)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'openslate-v9-'))
    try {
      const file = join(dir, 'openslate.db')
      const v9 = await v9Database(file)
      const before = await snapshot(v9, V9_TABLES)
      const logBefore = await changeLog(v9)
      untrack(v9)

      const reopened = track(openNodeDriver(file))
      expect(await userVersion(reopened)).toBe(9)
      expect(await runMigrations(reopened, UP_TO_V10)).toBe(10)
      untrack(reopened)

      const again = track(openNodeDriver(file))
      expect(await runMigrations(again, UP_TO_V10)).toBe(10) // idempotent
      await expectHealthyV10(again)
      expect(await snapshot(again, V9_TABLES)).toEqual(before)
      expect(await changeLog(again)).toEqual(logBefore)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  for (const [label, build] of [
    ['v1', buildShippedV1],
    ['v4', buildShippedV4],
    ['v5', buildShippedV5],
    ['v7', buildShippedV7],
    ['v8', buildShippedV8],
  ] as const) {
    it(`a populated shipped ${label} database reaches v10 with every row kept`, async () => {
      const d = track(openNodeDriver())
      await build(d)
      await seedCommon(d)
      const tables = await tablesOf(d)
      const countBefore: Record<string, number> = {}
      for (const t of tables) countBefore[t] = (await d.get<{ n: number }>(`SELECT count(*) AS n FROM "${t}"`))!.n
      const logBefore = await changeLog(d)
      expect(await runMigrations(d, UP_TO_V10)).toBe(10)
      await expectHealthyV10(d)
      for (const t of tables) {
        const n = (await d.get<{ n: number }>(`SELECT count(*) AS n FROM "${t}"`))!.n
        // v4 back-fills the join tables from the legacy member columns.
        if (t !== 'event_members' && t !== 'task_members') expect(n, t).toBe(countBefore[t])
      }
      expect(await changeLog(d)).toEqual(logBefore)
      expect(await schemaByName(d)).toEqual(await schemaByName(await freshV10()))
    })
  }

  it('an empty v9 database (onboarding not finished) upgrades cleanly', async () => {
    const d = track(openNodeDriver())
    await buildShippedV9(d)
    expect(await runMigrations(d, UP_TO_V10)).toBe(10)
    await expectHealthyV10(d)
  })
})

describe('an interrupted v10 migration', () => {
  it('rolls back a failure after the first CREATE TABLE, then succeeds on the next launch', async () => {
    const db = await v9Database()
    const before = await snapshot(db, V9_TABLES)
    const logBefore = await changeLog(db)
    const schema = await schemaByName(db)
    const failing: Migration = { ...V10_STEP, sql: `${V10_STEP.sql}\nSELECT * FROM no_such_table;` }
    await expect(runMigrations(db, [...UP_TO_V9, failing])).rejects.toThrow(/Migration v10 \(household_sync\) failed: .*no_such_table/)
    expect(await userVersion(db)).toBe(9)
    expect(await schemaByName(db)).toEqual(schema)
    expect(await tableExists(db, 'sync_records')).toBe(false)
    expect(await snapshot(db, V9_TABLES)).toEqual(before)
    expect(await changeLog(db)).toEqual(logBefore)

    expect(await runMigrations(db, UP_TO_V10)).toBe(10)
    await expectHealthyV10(db)
    expect(await snapshot(db, V9_TABLES)).toEqual(before)
  })
})

// ---------------------------------------------------------------------------
// backups across v10
// ---------------------------------------------------------------------------

describe('backups and v10', () => {
  const tablesOnly = (b: { tables: Record<string, unknown> }) => b.tables

  it('BACKUP_UPGRADES[10] is the identity: v10 changed no backed-up table', () => {
    const tables = { lists: [{ id: 'l1' }], kv: [] }
    expect(BACKUP_UPGRADES[10](tables)).toBe(tables)
  })

  it('a v9 database backs up to the same data after the upgrade, and that backup labelled v9 restores to the same rows', async () => {
    const db = await v9Database()
    const before = await snapshot(db, V9_TABLES)
    await runMigrations(db, UP_TO_V10)
    const v10Backup = await exportJson(db, { now: new Date('2026-12-20T00:00:00.000Z') })
    expect(v10Backup.schemaVersion).toBe(10)

    // A v9 backup has exactly this content (v10 changed no backed-up table): restore it labelled 9.
    const asV9 = { ...v10Backup, schemaVersion: 9 }
    const target = await freshV10()
    await importBackup(target, JSON.parse(JSON.stringify(asV9)))
    const backedUp = V9_TABLES.filter((t) => t !== 'notification_prefs')
    const restored = await snapshot(target, backedUp)
    for (const t of backedUp) {
      // Restore writes the rows as backed up; the touch trigger leaves updated_at alone.
      expect(restored[t], t).toEqual(before[t])
    }
    expect(tablesOnly(await exportJson(target, { now: new Date('2026-12-20T00:00:00.000Z') }))).toEqual(tablesOnly(v10Backup))
  })

  it('a backup carries no sync table and no sync.* key', async () => {
    const db = await v9Database()
    await runMigrations(db, UP_TO_V10)
    await db.exec(`
      INSERT INTO sync_records (table_name, row_id, change_tag, system_fields, stamp) VALUES ('lists', 'l1', 't', 'sf', '2026-12-01T00:00:00.000Z|d');
      INSERT INTO sync_quarantine (record_name, table_name, row_id, reason, shape, stamp, change_tag, system_fields, data, first_seen_at)
        VALUES ('lists:l2', 'lists', 'l2', 'invalid', 1, 's', 't', 'sf', '{}', 'now');
      INSERT INTO kv (key, value) VALUES ('sync.enabled', '1'), ('sync.epoch', 'e1'), ('sync.tokens', '{}'), ('sync.status', '{}'),
        ('sync.zone', '{}'), ('sync.upload', '{}'), ('sync.heldBack', '{}'), ('sync.join', 'j'), ('sync.quarantineChecked', 'b|o');
    `)
    const backup = await exportJson(db)
    expect(Object.keys(backup.tables)).not.toContain('sync_records')
    expect(Object.keys(backup.tables)).not.toContain('sync_quarantine')
    expect((backup.tables.kv ?? []).map((r) => r.key)).toEqual(['current_member_id', 'time_format'])
    expect(DEVICE_ONLY_TABLES).toContain('sync_records')
    expect(DEVICE_ONLY_TABLES).toContain('sync_quarantine')
    expect(BACKUP_KV_KEYS.filter((k) => k.startsWith('sync.'))).toEqual([])
  })

  it('Erase all data clears the sync tables and every sync.* key, and keeps device_id', async () => {
    const db = await v9Database()
    await runMigrations(db, UP_TO_V10)
    const deviceId = await db.get(`SELECT value FROM kv WHERE key = 'device_id'`)
    await db.exec(`
      INSERT INTO sync_records (table_name, row_id, change_tag, system_fields, stamp) VALUES ('lists', 'l1', 't', 'sf', '2026-12-01T00:00:00.000Z|d');
      INSERT INTO sync_quarantine (record_name, table_name, row_id, reason, shape, stamp, change_tag, system_fields, data, first_seen_at)
        VALUES ('lists:l2', 'lists', 'l2', 'invalid', 1, 's', 't', 'sf', '{}', 'now');
      INSERT INTO kv (key, value) VALUES ('sync.enabled', '1'), ('sync.epoch', 'e1'), ('sync.upload', '{}');
    `)
    await eraseAll(db)
    expect(await db.all('SELECT * FROM sync_records')).toEqual([])
    expect(await db.all('SELECT * FROM sync_quarantine')).toEqual([])
    expect(await db.all(`SELECT key FROM kv WHERE key LIKE 'sync.%'`)).toEqual([])
    expect(await db.get(`SELECT value FROM kv WHERE key = 'device_id'`)).toEqual(deviceId)
    expect(await changeLog(db)).toEqual([])
  })
})
