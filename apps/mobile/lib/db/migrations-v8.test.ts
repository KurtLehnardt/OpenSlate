/**
 * Schema v8 (calendar subscriptions: ics_subscriptions and ics_feed_cache):
 * above all, the upgrade of existing databases. Real iPads hold v7 data (and
 * possibly v1-v6 data), so each upgrade starts from the SHIPPED schema of that
 * version (testing/vN-schema.json), not from the current code's steps.
 * Everything runs real SQL on node:sqlite with the device's pragmas.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Driver } from './driver'
import { MIGRATIONS, SCHEMA_VERSION, SYNCED_TABLES, runMigrations, type Migration } from './migrations'
import { openNodeDriver } from './testing/node-driver'
import {
  V7_SCHEMA,
  V8_SCHEMA,
  buildShippedV1,
  buildShippedV2,
  buildShippedV3,
  buildShippedV4,
  buildShippedV5,
  buildShippedV6,
  buildShippedV7,
  schemaObjects,
  sha256,
} from './testing/v1-fixture'

vi.mock('react-native-get-random-values', () => ({}))

const UP_TO_V7 = MIGRATIONS.filter((m) => m.v <= 7)
const UP_TO_V8 = MIGRATIONS.filter((m) => m.v <= 8)
const V8_STEP = MIGRATIONS.find((m) => m.v === 8)!

/** Every table that existed at v7 (the same set as v5 and v6). */
const V7_TABLES = [
  'households', 'members', 'tasks', 'task_completions', 'lists', 'list_items', 'recipes', 'meals', 'events', 'rewards',
  'reward_redemptions', 'pantry_items', 'event_members', 'task_members', 'albums', 'media', 'notification_prefs',
] as const

const OLD = '2000-01-01T00:00:00.000Z'

type TestDb = ReturnType<typeof openNodeDriver>
const open: TestDb[] = []
const track = (d: TestDb): TestDb => (open.push(d), d)
function untrack(d: TestDb): void {
  d.close()
  open.splice(open.indexOf(d), 1)
}
afterEach(() => {
  for (const d of open.splice(0)) d.close()
})

const userVersion = async (d: Driver) => (await d.get<{ user_version: number }>('PRAGMA user_version'))!.user_version
const changeLog = (d: Driver) => d.all<Record<string, unknown>>('SELECT * FROM change_log ORDER BY seq')
const tableExists = async (d: Driver, name: string) => !!(await d.get(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`, [name]))
async function tablesOf(d: Driver): Promise<string[]> {
  const out: string[] = []
  for (const t of V7_TABLES) if (await tableExists(d, t)) out.push(t)
  return out
}
async function snapshot(d: Driver, tables: readonly string[]) {
  const out: Record<string, Record<string, unknown>[]> = {}
  for (const t of tables) out[t] = await d.all(`SELECT * FROM "${t}" ORDER BY id`)
  out.kv = await d.all('SELECT key, value FROM kv ORDER BY key')
  return out
}
async function counts(d: Driver, tables: readonly string[]) {
  const out: Record<string, number> = {}
  for (const t of [...tables, 'kv', 'change_log']) out[t] = (await d.get<{ n: number }>(`SELECT count(*) AS n FROM "${t}"`))!.n
  return out
}
const schemaByName = (d: Driver) =>
  d.all<{ type: string; name: string; tbl_name: string; sql: string | null }>(`SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name`)

/** A realistic household in plain SQL every version since v1 accepts. */
async function seedCommon(d: Driver): Promise<void> {
  await d.exec(`
    INSERT INTO households (id, name, timezone, settings) VALUES ('h1', 'Home "quoted" é', 'Pacific/Auckland', '{"week_start":1}');
    INSERT INTO members (id, household_id, name, role, color, sort_order) VALUES
      ('m1', 'h1', 'Mom', 'admin', '#f00', 0), ('m2', 'h1', 'Bo', 'child', '#0f0', 1);
    INSERT INTO events (id, household_id, member_id, title, start_time) VALUES ('e1', 'h1', 'm2', 'Soccer', '2026-12-01T17:00:00');
    INSERT INTO tasks (id, household_id, assigned_member_id, title, star_value) VALUES ('t1', 'h1', 'm2', 'Dishes', 3);
    INSERT INTO task_completions (id, task_id, member_id, completed_at, stars_earned) VALUES ('c1', 't1', 'm2', '2026-12-01T08:00:00.000Z', 3);
    INSERT INTO lists (id, household_id, name, is_default) VALUES ('l1', 'h1', 'Groceries', 1);
    INSERT INTO list_items (id, list_id, text, checked) VALUES ('li1', 'l1', 'Milk', 1);
    INSERT INTO recipes (id, household_id, title, tags) VALUES ('r1', 'h1', 'Chili', '["dinner"]');
    INSERT INTO meals (id, household_id, date, meal_type, title, recipe_id) VALUES ('ml1', 'h1', '2026-12-06', 'dinner', 'Chili', 'r1');
    INSERT INTO rewards (id, household_id, title, star_cost) VALUES ('rw1', 'h1', 'Ice cream', 5);
    INSERT INTO notification_prefs (id, event_reminder_minutes) VALUES ('device', 30);
    INSERT INTO kv (key, value) VALUES ('onboarding_complete', '1'), ('current_member_id', 'm1');
  `)
}

async function v7Database(location?: string): Promise<TestDb> {
  const d = track(openNodeDriver(location))
  await buildShippedV7(d)
  expect(await userVersion(d)).toBe(7)
  await seedCommon(d)
  await d.exec(`
    UPDATE recipes SET source_url = 'https://chili.example.com/' WHERE id = 'r1';
    INSERT INTO event_members (id, event_id, member_id) VALUES ('j1', 'e1', 'm2');
    INSERT INTO albums (id, household_id, title) VALUES ('a1', 'h1', 'Summer');
    INSERT INTO media (id, household_id, album_id, file_name, caption) VALUES ('x1', 'h1', 'a1', 'x1.jpg', 'Beach');
  `)
  for (const t of V7_TABLES) await d.run(`UPDATE "${t}" SET updated_at = ?`, [OLD])
  await d.run(`DELETE FROM change_log WHERE seq % 3 = 0`)
  return d
}

const freshV8 = async () => {
  const d = track(openNodeDriver())
  await runMigrations(d, UP_TO_V8)
  return d
}

async function expectHealthyV8(d: Driver): Promise<void> {
  expect(await userVersion(d)).toBe(8)
  expect(await d.all('PRAGMA foreign_key_check')).toEqual([])
  expect(await d.get('PRAGMA integrity_check')).toEqual({ integrity_check: 'ok' })
  expect(await d.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 })
}

const strip = (objs: { type: string; name: string; tbl_name: string; sha256: string | null }[]) =>
  objs.map(({ type, name, tbl_name, sha256: h }) => ({ type, name, tbl_name, sha256: h }))

// ---------------------------------------------------------------------------
// golden schemas
// ---------------------------------------------------------------------------

describe('R4.1 / R4.2 v8 golden schema', () => {
  it('the fixture is self-consistent (each sha256 matches its SQL)', () => {
    expect(V8_SCHEMA.userVersion).toBe(8)
    for (const o of V8_SCHEMA.objects) expect(o.sha256, o.name).toBe(o.sql === null ? null : sha256(o.sql))
  })

  it('the current code up to v7 still produces exactly the shipped v7 sqlite_master', async () => {
    const d = track(openNodeDriver())
    expect(await runMigrations(d, UP_TO_V7)).toBe(7)
    expect(strip(await schemaObjects(d))).toEqual(strip(V7_SCHEMA.objects))
  })

  it('a fresh install produces exactly the v8 golden sqlite_master', async () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(8)
    expect(V8_STEP.name).toBe('ics_subscriptions')
    expect(V8_STEP.fkOff).toBeUndefined()
    expect(strip(await schemaObjects(await freshV8()))).toEqual(strip(V8_SCHEMA.objects))
  })

  it('v8 only adds objects of the two new tables and changes nothing that existed', () => {
    const byName = (f: typeof V7_SCHEMA) => new Map(f.objects.map((o) => [`${o.type}:${o.name}`, o]))
    const v7 = byName(V7_SCHEMA)
    const v8 = byName(V8_SCHEMA)
    expect([...v7.keys()].filter((k) => !v8.has(k))).toEqual([])
    expect([...v7.keys()].filter((k) => v8.get(k)!.sha256 !== v7.get(k)!.sha256)).toEqual([])
    const added = [...v8.entries()].filter(([k]) => !v7.has(k))
    expect(added.length).toBeGreaterThanOrEqual(7)
    for (const [, o] of added) expect(['ics_subscriptions', 'ics_feed_cache']).toContain(o.tbl_name)
    const names = added.map(([k]) => k)
    expect(names).toEqual(expect.arrayContaining(['table:ics_subscriptions', 'table:ics_feed_cache', 'index:ics_subscriptions_household', 'trigger:ics_subscriptions_ai', 'trigger:ics_subscriptions_au', 'trigger:ics_subscriptions_ad']))
  })

  it('ics_subscriptions is a synced table and ics_feed_cache is not', () => {
    expect(SYNCED_TABLES).toContain('ics_subscriptions')
    expect(SYNCED_TABLES).not.toContain('ics_feed_cache')
    expect(SYNCED_TABLES.indexOf('ics_subscriptions')).toBeGreaterThan(SYNCED_TABLES.indexOf('households'))
  })
})

// ---------------------------------------------------------------------------
// upgrades
// ---------------------------------------------------------------------------

describe('R4.2 upgrading a populated v7 database to v8', () => {
  it('keeps every row and count, logs nothing and touches no timestamp; the new tables are empty', async () => {
    const db = await v7Database()
    const before = await snapshot(db, V7_TABLES)
    const countsBefore = await counts(db, V7_TABLES)
    const logBefore = await changeLog(db)
    expect(logBefore.length).toBeGreaterThan(5)

    expect(await runMigrations(db, UP_TO_V8)).toBe(8)
    await expectHealthyV8(db)

    expect(await counts(db, V7_TABLES)).toEqual(countsBefore)
    expect(await snapshot(db, V7_TABLES)).toEqual(before)
    for (const t of V7_TABLES) for (const r of await db.all<{ updated_at: string }>(`SELECT updated_at FROM "${t}"`)) expect(r.updated_at, t).toBe(OLD)
    expect(await changeLog(db)).toEqual(logBefore)
    expect(await db.get('SELECT count(*) AS n FROM ics_subscriptions')).toEqual({ n: 0 })
    expect(await db.get('SELECT count(*) AS n FROM ics_feed_cache')).toEqual({ n: 0 })
  })

  it('ends with exactly the schema of a fresh v8 install (every name and SQL, triggers included)', async () => {
    const db = await v7Database()
    await runMigrations(db, UP_TO_V8)
    expect(await schemaByName(db)).toEqual(await schemaByName(await freshV8()))
  })

  it('upgrades an on-disk v7 file across a close and reopen (as on the device)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'openslate-v8-'))
    try {
      const file = join(dir, 'openslate.db')
      const v7 = await v7Database(file)
      const before = await snapshot(v7, V7_TABLES)
      const logBefore = await changeLog(v7)
      untrack(v7)
      const reopened = track(openNodeDriver(file))
      expect(await userVersion(reopened)).toBe(7)
      expect(await runMigrations(reopened, UP_TO_V8)).toBe(8)
      untrack(reopened)
      const again = track(openNodeDriver(file))
      expect(await runMigrations(again, UP_TO_V8)).toBe(8) // idempotent
      await expectHealthyV8(again)
      expect(await snapshot(again, V7_TABLES)).toEqual(before)
      expect(await changeLog(again)).toEqual(logBefore)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('R4.2 upgrading older shipped databases straight to v8', () => {
  for (const [label, build] of [
    ['v1', buildShippedV1],
    ['v2', buildShippedV2],
    ['v3', buildShippedV3],
    ['v4', buildShippedV4],
    ['v5', buildShippedV5],
    ['v6', buildShippedV6],
  ] as const) {
    it(`a populated shipped ${label} database reaches v8 with every row kept`, async () => {
      const d = track(openNodeDriver())
      await build(d)
      await seedCommon(d)
      const tables = await tablesOf(d)
      const before = await snapshot(d, tables)
      const countsBefore = await counts(d, tables)
      const logBefore = await changeLog(d)
      expect(await runMigrations(d, UP_TO_V8)).toBe(8)
      await expectHealthyV8(d)
      // Later steps only add columns (meal_id v2, list_type v3, source_url v6, completed_by v7).
      const dropAdded = (rows: Record<string, unknown>[]) =>
        rows.map((r) => {
          const { meal_id: _m, list_type: _l, source_url: _s, completed_by: _c, ...rest } = r
          return rest
        })
      const after = await snapshot(d, tables)
      for (const t of [...tables, 'kv']) expect(dropAdded(after[t]), t).toEqual(dropAdded(before[t]))
      const countsAfter = await counts(d, tables)
      for (const t of Object.keys(countsBefore)) expect(countsAfter[t], t).toBe(countsBefore[t])
      expect(await changeLog(d)).toEqual(logBefore)
      expect(await schemaByName(d)).toEqual(await schemaByName(await freshV8()))
    })
  }

  it('an empty v7 database (onboarding not finished) upgrades cleanly', async () => {
    const d = track(openNodeDriver())
    await buildShippedV7(d)
    expect(await runMigrations(d, UP_TO_V8)).toBe(8)
    await expectHealthyV8(d)
  })
})

// ---------------------------------------------------------------------------
// R4.3 interrupted migration
// ---------------------------------------------------------------------------

describe('R4.3 an interrupted v8 migration', () => {
  it('rolls back a crash after the triggers, then succeeds on the next launch', async () => {
    const db = await v7Database()
    const before = await snapshot(db, V7_TABLES)
    const logBefore = await changeLog(db)
    const schema = await schemaByName(db)
    const failing: Migration = {
      ...V8_STEP,
      run: async (t) => {
        await V8_STEP.run!(t)
        await t.run(`INSERT INTO ics_subscriptions (id, household_id, url, name, color) VALUES ('s1', 'h1', 'https://example.com/c.ics', 'x', '#4F46E5')`)
        throw new Error('power cut')
      },
    }
    await expect(runMigrations(db, [...UP_TO_V7, failing])).rejects.toThrow('Migration v8 (ics_subscriptions) failed: power cut')
    expect(await userVersion(db)).toBe(7)
    expect(await tableExists(db, 'ics_subscriptions')).toBe(false)
    expect(await schemaByName(db)).toEqual(schema)
    expect(await snapshot(db, V7_TABLES)).toEqual(before)
    expect(await changeLog(db)).toEqual(logBefore)

    expect(await runMigrations(db, UP_TO_V8)).toBe(8)
    await expectHealthyV8(db)
    expect(await changeLog(db)).toEqual(logBefore)
  })

  it('rolls back a failure in the SQL', async () => {
    const db = await v7Database()
    const schema = await schemaByName(db)
    const failing: Migration = { ...V8_STEP, sql: `${V8_STEP.sql}\nSELECT * FROM no_such_table;` }
    await expect(runMigrations(db, [...UP_TO_V7, failing])).rejects.toThrow(/no_such_table/)
    expect(await userVersion(db)).toBe(7)
    expect(await schemaByName(db)).toEqual(schema)
  })
})

// ---------------------------------------------------------------------------
// behaviour of the new tables
// ---------------------------------------------------------------------------

describe('ics_subscriptions and ics_feed_cache at v8', () => {
  it('F4 the fetch state columns are checked in the device-only table', async () => {
    const db = await ready()
    await insertSub(db)
    const add = (cols: string, values: (string | null)[]) =>
      db.run(`INSERT INTO ics_feed_cache (subscription_id, ${cols}) VALUES ('s1', ${values.map(() => '?').join(', ')})`, values)
    await expect(add('last_success_at', ['yesterday'])).rejects.toThrow(/CHECK/)
    await expect(add('body', ['BEGIN:VCALENDAR'])).rejects.toThrow(/CHECK/) // a copy needs its fetched_at
    await add('last_error', ['not found']) // an error with no copy is fine
    expect(await db.get(`SELECT body, fetched_at, last_success_at, last_error FROM ics_feed_cache`)).toEqual({ body: null, fetched_at: null, last_success_at: null, last_error: 'not found' })
  })

  const insertSub = (d: Driver, over: Record<string, string | number | null> = {}) => {
    const row = { id: 's1', household_id: 'h1', url: 'https://example.com/c.ics', name: 'Team', color: '#4F46E5', ...over }
    const cols = Object.keys(row)
    return d.run(`INSERT INTO ics_subscriptions (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, Object.values(row))
  }

  async function ready() {
    const db = await v7Database()
    await runMigrations(db, UP_TO_V8)
    await db.run('DELETE FROM change_log')
    return db
  }

  it('has the columns and defaults the spec lists', async () => {
    const db = await ready()
    const cols = (await db.all<{ name: string; notnull: number; dflt_value: string | null }>(`PRAGMA table_info(ics_subscriptions)`)).map((c) => c.name)
    expect(cols).toEqual(['id', 'household_id', 'url', 'name', 'color', 'member_ids', 'enabled', 'created_at', 'updated_at'])
    await insertSub(db)
    expect(await db.get(`SELECT member_ids, enabled FROM ics_subscriptions`)).toEqual({ member_ids: '[]', enabled: 1 })
    expect(await db.all(`PRAGMA table_info(ics_feed_cache)`).then((r) => r.map((c) => (c as { name: string }).name))).toEqual([
      'subscription_id', 'body', 'fetched_at', 'etag', 'last_modified', 'last_success_at', 'last_error',
    ])
  })

  it.each([
    ['an http address', { url: 'http://example.com/c.ics' }],
    ['an empty address', { url: '' }],
    ['an address over 2048 characters', { url: `https://example.com/${'a'.repeat(2050)}` }],
    ['an empty name', { name: '' }],
    ['a name over 100 characters', { name: 'n'.repeat(101) }],
    ['a colour that is not a hex value', { color: 'red' }],
    ['member_ids that is not an array', { member_ids: '{"a":1}' }],
    ['member_ids that is not JSON', { member_ids: 'nope' }],
    ['enabled outside 0 and 1', { enabled: 2 }],
    ['a household that does not exist', { household_id: 'nobody' }],
  ])('refuses %s', async (_l, over) => {
    const db = await ready()
    await expect(insertSub(db, over)).rejects.toThrow()
  })

  it('accepts an https address in any case of scheme', async () => {
    const db = await ready()
    await insertSub(db, { url: 'HTTPS://example.com/c.ics', member_ids: '["m1","m2"]' })
    expect(await db.get('SELECT count(*) AS n FROM ics_subscriptions')).toEqual({ n: 1 })
  })

  it('the change_log triggers log inserts, real updates and deletes, and a no-op update is silent', async () => {
    const db = await ready()
    await insertSub(db)
    await db.run(`UPDATE ics_subscriptions SET name = name WHERE id = 's1'`)
    await db.run(`UPDATE ics_subscriptions SET name = 'Renamed' WHERE id = 's1'`)
    expect((await db.get<{ updated_at: string }>(`SELECT updated_at FROM ics_subscriptions WHERE id = 's1'`))!.updated_at).not.toBe(OLD)
    await db.run(`DELETE FROM ics_subscriptions WHERE id = 's1'`)
    expect(await db.all('SELECT table_name, row_id, op FROM change_log ORDER BY seq')).toEqual([
      { table_name: 'ics_subscriptions', row_id: 's1', op: 'I' },
      { table_name: 'ics_subscriptions', row_id: 's1', op: 'U' },
      { table_name: 'ics_subscriptions', row_id: 's1', op: 'D' },
    ])
  })

  it('the update trigger covers every column', async () => {
    const db = await ready()
    const sql = (await db.get<{ sql: string }>(`SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'ics_subscriptions_au'`))!.sql
    for (const c of await db.all<{ name: string }>(`PRAGMA table_info(ics_subscriptions)`)) {
      expect(sql).toContain(`OLD."${c.name}"`)
      expect(sql).toContain(`NEW."${c.name}"`)
    }
  })

  it('R4.8 the cached copy is not logged and goes away with its subscription or household', async () => {
    const db = await ready()
    await insertSub(db)
    await db.run(`INSERT INTO ics_feed_cache (subscription_id, body, fetched_at) VALUES ('s1', 'BEGIN:VCALENDAR', '2026-12-10T12:00:00.000Z')`)
    expect((await db.all(`SELECT * FROM change_log WHERE table_name = 'ics_feed_cache'`))).toEqual([])
    await db.run(`DELETE FROM ics_subscriptions WHERE id = 's1'`)
    expect(await db.get('SELECT count(*) AS n FROM ics_feed_cache')).toEqual({ n: 0 })

    await insertSub(db, { id: 's2' })
    await db.run(`INSERT INTO ics_feed_cache (subscription_id, body, fetched_at) VALUES ('s2', 'x', '2026-12-10T12:00:00.000Z')`)
    await db.run(`DELETE FROM households WHERE id = 'h1'`)
    expect(await db.get('SELECT count(*) AS n FROM ics_subscriptions')).toEqual({ n: 0 })
    expect(await db.get('SELECT count(*) AS n FROM ics_feed_cache')).toEqual({ n: 0 })
  })

  it('refuses a cached copy for a subscription that does not exist, and a second copy for one', async () => {
    const db = await ready()
    await expect(db.run(`INSERT INTO ics_feed_cache (subscription_id, body, fetched_at) VALUES ('nope', 'x', '2026-12-10T12:00:00.000Z')`)).rejects.toThrow(/FOREIGN KEY/)
    await insertSub(db)
    await db.run(`INSERT INTO ics_feed_cache (subscription_id, body, fetched_at) VALUES ('s1', 'x', '2026-12-10T12:00:00.000Z')`)
    await expect(db.run(`INSERT INTO ics_feed_cache (subscription_id, body, fetched_at) VALUES ('s1', 'y', '2026-12-10T12:00:00.000Z')`)).rejects.toThrow()
  })
})
