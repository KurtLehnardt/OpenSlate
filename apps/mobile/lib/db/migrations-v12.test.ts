/**
 * Schema v12 (household sync files: sync_files; docs/specs/household-sync.md
 * 14.2). Above all, the upgrade of existing databases: the owner's iPad holds
 * v11 data with real photos (albums and media rows naming files in photos/)
 * and runs this step on its next install, so the upgrade starts from the
 * SHIPPED v11 schema (testing/v11-schema.json), not from the current code's
 * steps, and every row, kv key, change_log entry and sync bookkeeping row must
 * come through unchanged. Also the backup side of v12: a backup never carries
 * sync_files, Erase all data clears it, BACKUP_UPGRADES[12] is the identity,
 * and a v11 backup restores on v12. Everything runs real SQL on node:sqlite
 * with the device's pragmas.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Driver } from './driver'
import { MIGRATIONS, SCHEMA_VERSION, SYNC_DEVICE_TABLES, runMigrations } from './migrations'
import { openNodeDriver } from './testing/node-driver'
import { V11_SCHEMA, V12_SCHEMA, buildShippedV10, buildShippedV11, schemaObjects, sha256 } from './testing/v1-fixture'

vi.mock('react-native-get-random-values', () => ({}))
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))
const { BACKUP_UPGRADES, DEVICE_ONLY_TABLES, eraseAll, exportJson, importBackup } = await import('./backup')

const UP_TO_V11 = MIGRATIONS.filter((m) => m.v <= 11)
const UP_TO_V12 = MIGRATIONS.filter((m) => m.v <= 12)
const V12_STEP = MIGRATIONS.find((m) => m.v === 12)!

/** Every table with an id column at v11. */
const V11_TABLES = [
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
  'meal_series',
] as const

/** The v11 tables keyed otherwise than by id. */
const V11_KEYED = {
  kv: 'key',
  ics_feed_cache: 'subscription_id',
  sync_records: 'table_name, row_id',
  sync_quarantine: 'record_name',
} as const

/** As many photos and videos as the owner's iPad has. */
const PHOTOS = 73
const OLD = '2000-01-01T00:00:00.000Z'

type TestDb = ReturnType<typeof openNodeDriver>
const open: TestDb[] = []
const track = (d: TestDb): TestDb => {
  open.push(d)
  return d
}
afterEach(() => {
  for (const d of open.splice(0)) d.close()
})

const userVersion = async (d: Driver) => (await d.get<{ user_version: number }>('PRAGMA user_version'))!.user_version
const changeLog = (d: Driver) => d.all<Record<string, unknown>>('SELECT * FROM change_log ORDER BY seq')
const tableExists = async (d: Driver, name: string) => !!(await d.get(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`, [name]))
const strip = (objs: { type: string; name: string; tbl_name: string; sha256: string | null }[]) =>
  objs.map(({ type, name, tbl_name, sha256: h }) => ({ type, name, tbl_name, sha256: h }))
const byName = (objs: { type: string; name: string; sha256: string | null }[]) => Object.fromEntries(objs.map((o) => [`${o.type}:${o.name}`, o.sha256]))

/** Every row of every table the database has, kv, the feed cache and the sync tables included. */
async function snapshot(d: Driver): Promise<Record<string, Record<string, unknown>[]>> {
  const out: Record<string, Record<string, unknown>[]> = {}
  for (const t of V11_TABLES) out[t] = await d.all(`SELECT * FROM "${t}" ORDER BY id`)
  for (const [t, key] of Object.entries(V11_KEYED)) out[t] = await d.all(`SELECT * FROM "${t}" ORDER BY ${key}`)
  return out
}

const fileName = (i: number) => `${String(i).padStart(4, '0')}abcdef-${i}.${i % 10 === 0 ? 'mov' : i % 3 === 0 ? 'heic' : 'jpg'}`

/**
 * The owner's iPad: exactly the shipped v11 schema, with albums (one the screensaver shows, one with a cover), 73
 * photos and videos (some in no album, captions with every kind of text, some without a date), reward and recipe
 * pictures, sync on with bookkeeping, and a change log.
 */
async function v11Database(): Promise<TestDb> {
  const d = track(openNodeDriver())
  await buildShippedV11(d)
  expect(await userVersion(d)).toBe(11)
  expect(await tableExists(d, 'sync_files')).toBe(false)
  await d.exec(`
    INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'Europe/Berlin');
    INSERT INTO members (id, household_id, name, role, color) VALUES ('m1', 'h1', 'Mom', 'admin', '#f00'), ('m2', 'h1', 'Bo', 'child', '#0f0');
    INSERT INTO albums (id, household_id, title, is_screensaver, sort_order) VALUES
      ('a1', 'h1', 'Summer 🌞', 1, 0), ('a2', 'h1', 'Grandma''s "birthday"', 0, 1), ('a3', 'h1', 'Empty', 0, 2);
    INSERT INTO rewards (id, household_id, title, star_cost, image_url) VALUES ('rw1', 'h1', 'Ice cream', 5, 'file:rw1abc.jpg'), ('rw2', 'h1', 'Park', 3, 'https://example.com/p.png');
    INSERT INTO recipes (id, household_id, title, image_url) VALUES ('r1', 'h1', 'Chili', 'file:r1abc.jpg');
    INSERT INTO lists (id, household_id, name) VALUES ('l1', 'h1', 'Groceries');
    INSERT INTO kv (key, value) VALUES ('onboarding_complete', '1'), ('current_member_id', 'm1'), ('sync.enabled', '1'), ('sync.epoch', 'e1'),
      ('sync.status', '{"paused":null}'), ('backup.includePhotos', '1');
    INSERT INTO sync_records (table_name, row_id, change_tag, system_fields, stamp) VALUES ('lists', 'l1', 'tag1', 'sf', '2026-12-01T00:00:00.000Z|dev');
    INSERT INTO sync_records (table_name, row_id, stamp, deleted, deleted_at) VALUES ('lists', 'l0', '2026-12-01T00:00:00.000Z|dev', 1, '2026-12-02T00:00:00.000Z');
    INSERT INTO sync_quarantine (record_name, table_name, row_id, reason, shape, stamp, change_tag, system_fields, data, first_seen_at)
      VALUES ('lists:q1', 'lists', 'q1', 'invalid', 2, 's', 't', 'sf', '{}', '2026-12-01T00:00:00.000Z');
  `)
  for (let i = 1; i <= PHOTOS; i++) {
    const video = i % 10 === 0
    await d.run(
      `INSERT INTO media (id, household_id, album_id, type, file_name, width, height, duration_seconds, taken_at, caption, sort_order)
       VALUES (?, 'h1', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        `x${i}`,
        i % 4 === 0 ? null : i % 2 === 0 ? 'a2' : 'a1',
        video ? 'video' : 'photo',
        fileName(i),
        i % 5 === 0 ? null : 4032,
        i % 5 === 0 ? null : 3024,
        video ? 12 + i : null,
        i % 7 === 0 ? null : `2026-0${1 + (i % 9)}-1${i % 10}T10:00:00.000Z`,
        i % 6 === 0 ? `Caption ${i}: Äpfel & "quotes", 日本, 👩‍👧‍👦\nsecond line` : null,
        i,
      ]
    )
  }
  await d.run(`UPDATE albums SET cover_media_id = 'x2' WHERE id = 'a2'`)
  for (const t of V11_TABLES) await d.run(`UPDATE "${t}" SET updated_at = ?`, [OLD])
  // Phases 1 to 4 keep albums and media out of the synced set: their entries wait. Some others were acknowledged.
  await d.run(`DELETE FROM change_log WHERE table_name NOT IN ('albums', 'media') AND seq % 2 = 0`)
  return d
}

async function expectHealthy(d: Driver, version: number): Promise<void> {
  expect(await userVersion(d)).toBe(version)
  expect(await d.all('PRAGMA foreign_key_check')).toEqual([])
  expect(await d.get('PRAGMA integrity_check')).toEqual({ integrity_check: 'ok' })
  expect(await d.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 })
}

describe('v12 golden schema', () => {
  it('the fixture is self-consistent (each sha256 matches its SQL)', () => {
    expect(V12_SCHEMA.userVersion).toBe(12)
    for (const o of V12_SCHEMA.objects) expect(o.sha256, o.name).toBe(o.sql === null ? null : sha256(o.sql))
  })

  it("the current code's steps up to v11 still produce exactly the v11 sqlite_master", async () => {
    const d = track(openNodeDriver())
    expect(await runMigrations(d, UP_TO_V11)).toBe(11)
    expect(strip(await schemaObjects(d))).toEqual(strip(V11_SCHEMA.objects))
  })

  it('a fresh install produces exactly the v12 golden sqlite_master', async () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(12)
    expect(V12_STEP.name).toBe('sync_files')
    // One CREATE TABLE: no rebuild, no trigger, foreign keys stay on.
    expect(V12_STEP.fkOff).toBeUndefined()
    expect(V12_STEP.run).toBeUndefined()
    const d = track(openNodeDriver())
    expect(await runMigrations(d, UP_TO_V12)).toBe(12)
    expect(strip(await schemaObjects(d))).toEqual(strip(V12_SCHEMA.objects))
  })

  it('v12 adds only sync_files (no trigger, no index besides its key) and changes or removes nothing', () => {
    const v11 = byName(V11_SCHEMA.objects)
    const v12 = byName(V12_SCHEMA.objects)
    expect(Object.keys(v12).filter((k) => !(k in v11))).toEqual(['table:sync_files'])
    expect(Object.keys(v11).filter((k) => v12[k] !== v11[k])).toEqual([])
  })

  it('sync_files is device-only and keyed by kind and name, with the states and kinds of 14.2', async () => {
    expect(SYNC_DEVICE_TABLES).toContain('sync_files')
    expect(DEVICE_ONLY_TABLES).toContain('sync_files')
    const d = track(openNodeDriver())
    await runMigrations(d, UP_TO_V12)
    await d.run(`INSERT INTO sync_files (kind, name, state) VALUES ('photo', 'a.jpg', 'upload')`)
    await expect(d.run(`INSERT INTO sync_files (kind, name, state) VALUES ('photo', 'a.jpg', 'done')`)).rejects.toThrow(/UNIQUE|PRIMARY/)
    await d.run(`INSERT INTO sync_files (kind, name, state) VALUES ('reward', 'a.jpg', 'download'), ('recipe', 'b.jpg', 'too_large')`)
    await expect(d.run(`INSERT INTO sync_files (kind, name, state) VALUES ('video', 'c.mov', 'upload')`)).rejects.toThrow(/CHECK/)
    await expect(d.run(`INSERT INTO sync_files (kind, name, state) VALUES ('photo', 'c.jpg', 'waiting')`)).rejects.toThrow(/CHECK/)
    await expect(d.run(`INSERT INTO sync_files (kind, name, state, attempts) VALUES ('photo', 'd.jpg', 'upload', -1)`)).rejects.toThrow(/CHECK/)
    // Writing it logs nothing: it is not a synced table.
    expect(await changeLog(d)).toEqual([])
  })
})

describe("upgrading the owner's populated v11 database (73 photos) to v12", () => {
  it('keeps every row, album, photo, picture, kv key, change_log entry and sync bookkeeping row; no timestamp moves', async () => {
    const db = await v11Database()
    const before = await snapshot(db)
    const logBefore = await changeLog(db)
    expect(before.media).toHaveLength(PHOTOS)
    expect(before.albums).toHaveLength(3)
    expect(new Set(logBefore.filter((e) => e.table_name === 'media').map((e) => e.row_id)).size).toBe(PHOTOS)

    expect(await runMigrations(db, UP_TO_V12)).toBe(12)
    await expectHealthy(db, 12)

    expect(await snapshot(db)).toEqual(before)
    expect(await changeLog(db)).toEqual(logBefore)
    for (const t of V11_TABLES) for (const r of (await snapshot(db))[t]) expect(r.updated_at, `${t}.${String(r.id)}`).toBe(OLD)
    expect(await db.all('SELECT * FROM sync_files')).toEqual([])
    // The file names, the album links and the cover are byte for byte the same.
    const media = await db.all<{ id: string; file_name: string; album_id: string | null }>('SELECT id, file_name, album_id FROM media ORDER BY sort_order')
    expect(media.map((m) => m.file_name)).toEqual(Array.from({ length: PHOTOS }, (_, i) => fileName(i + 1)))
    expect((await db.get<{ cover_media_id: string }>(`SELECT cover_media_id FROM albums WHERE id = 'a2'`))!.cover_media_id).toBe('x2')
  })

  it('ends with exactly the v12 golden schema and that of a fresh install, and the triggers still log', async () => {
    const db = await v11Database()
    await runMigrations(db, UP_TO_V12)
    expect(byName(await schemaObjects(db))).toEqual(byName(V12_SCHEMA.objects))
    await db.run('DELETE FROM change_log')
    await db.run(`UPDATE media SET caption = 'New' WHERE id = 'x1'`)
    await db.run(`DELETE FROM media WHERE id = 'x2'`)
    expect((await db.all<{ table_name: string; row_id: string; op: string }>('SELECT table_name, row_id, op FROM change_log ORDER BY seq')).map((e) => `${e.table_name}:${e.row_id}:${e.op}`)).toEqual([
      'media:x1:U',
      'albums:a2:U',
      'media:x2:D',
    ])
  })

  it('a step that fails leaves the database at v11 with every photo row', async () => {
    const db = await v11Database()
    const before = await snapshot(db)
    const broken = [...UP_TO_V11, { ...V12_STEP, sql: `${V12_STEP.sql ?? ''}\nCREATE TABLE sync_files (x TEXT);` }]
    await expect(runMigrations(db, broken)).rejects.toThrow(/Migration v12 \(sync_files\) failed/)
    expect(await userVersion(db)).toBe(11)
    expect(await tableExists(db, 'sync_files')).toBe(false)
    expect(await snapshot(db)).toEqual(before)
  })

  it('an older database (v10) goes through v11 and v12 in one start', async () => {
    const d = track(openNodeDriver())
    await buildShippedV10(d)
    await d.exec(`INSERT INTO households (id, name) VALUES ('h1', 'Home'); INSERT INTO media (id, household_id, file_name) VALUES ('x1', 'h1', 'x1.jpg');`)
    expect(await runMigrations(d, UP_TO_V12)).toBe(12)
    await expectHealthy(d, 12)
    expect(await d.all('SELECT id, file_name FROM media')).toEqual([{ id: 'x1', file_name: 'x1.jpg' }])
  })
})

describe('backups and v12', () => {
  it('BACKUP_UPGRADES[12] is the identity', () => {
    const tables = { media: [{ id: 'x1' }] }
    expect(BACKUP_UPGRADES[12](tables)).toBe(tables)
  })

  it('a backup never carries sync_files; it round-trips the 73 photo rows exactly and keeps this device\'s sync_files', async () => {
    const db = await v11Database()
    await runMigrations(db, UP_TO_V12)
    await db.exec(`DELETE FROM kv WHERE key LIKE 'sync.%'`)
    await db.run(`INSERT INTO sync_files (kind, name, state, system_fields) VALUES ('photo', ?, 'done', 'sf')`, [fileName(1)])
    const backup = await exportJson(db)
    expect(backup.schemaVersion).toBe(SCHEMA_VERSION)
    expect(Object.keys(backup.tables)).not.toContain('sync_files')
    expect(backup.tables.media).toHaveLength(PHOTOS)
    const media = await db.all('SELECT * FROM media ORDER BY id')
    const albums = await db.all('SELECT * FROM albums ORDER BY id')
    await importBackup(db, backup)
    expect(await db.all('SELECT * FROM media ORDER BY id')).toEqual(media)
    expect(await db.all('SELECT * FROM albums ORDER BY id')).toEqual(albums)
    expect(await db.all('SELECT kind, name, state FROM sync_files')).toEqual([{ kind: 'photo', name: fileName(1), state: 'done' }])
  })

  it('a v11 backup with photos restores on v12 and later unchanged', async () => {
    const db = await v11Database()
    await db.exec(`DELETE FROM kv WHERE key LIKE 'sync.%'`)
    const v11Backup = await exportJson(db)
    expect(v11Backup.schemaVersion).toBe(SCHEMA_VERSION)
    const target = track(openNodeDriver())
    // The current schema: importBackup upgrades to the current format, which a v12 table could not hold.
    await runMigrations(target)
    await importBackup(target, { ...v11Backup, schemaVersion: 11 })
    expect(await target.all('SELECT * FROM media ORDER BY id')).toEqual(await db.all('SELECT * FROM media ORDER BY id'))
    expect(await target.all('SELECT * FROM albums ORDER BY id')).toEqual(await db.all('SELECT * FROM albums ORDER BY id'))
  })

  it('Erase all data clears sync_files', async () => {
    const db = await v11Database()
    await runMigrations(db, UP_TO_V12)
    await db.run(`INSERT INTO sync_files (kind, name, state) VALUES ('photo', 'a.jpg', 'upload')`)
    await eraseAll(db)
    expect(await db.all('SELECT * FROM sync_files')).toEqual([])
    expect(await db.all('SELECT * FROM media')).toEqual([])
  })
})
