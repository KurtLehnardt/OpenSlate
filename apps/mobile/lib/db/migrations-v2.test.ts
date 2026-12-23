/**
 * Schema v2 (pantry_items, events.meal_id): fresh installs and, above all, the
 * upgrade of an existing v1 database (real devices already hold v1 data).
 * Everything runs real SQL on node:sqlite with the device's pragmas.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subscribe } from './bus'
import type { Driver } from './driver'
import { MIGRATIONS, SCHEMA_VERSION, SYNCED_TABLES, runMigrations, type Migration } from './migrations'
import { decodeRow, encodeRow } from './rows'
import { openNodeDriver } from './testing/node-driver'
import { buildShippedV1 } from './testing/v1-fixture'

// lib/utils imports the React Native polyfill (Flow source); Node has crypto already.
vi.mock('react-native-get-random-values', () => ({}))
const { createRepos } = await import('./repos/index')

const V1_ONLY = MIGRATIONS.filter((m) => m.v === 1)
const V2_STEP = MIGRATIONS.find((m) => m.v === 2)!
/** The steps up to v2: these tests pin the v1 -> v2 upgrade, whatever later steps exist. */
const UP_TO_V2 = MIGRATIONS.filter((m) => m.v <= 2)

/** Every table that existed at v1, ordered so parents come first. */
const V1_TABLES = [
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
  'notification_prefs',
] as const

const OLD = '2000-01-01T00:00:00.000Z'

type TestDb = ReturnType<typeof openNodeDriver>
const open: TestDb[] = []
function track(d: TestDb): TestDb {
  open.push(d)
  return d
}
afterEach(() => {
  for (const d of open.splice(0)) d.close()
})

const userVersion = async (d: Driver) => (await d.get<{ user_version: number }>('PRAGMA user_version'))!.user_version
const changeLog = (d: Driver) => d.all<Record<string, unknown>>('SELECT * FROM change_log ORDER BY seq')
const columns = async (d: Driver, table: string) =>
  (await d.all<{ name: string }>(`PRAGMA table_info("${table}")`)).map((c) => c.name)
const tableExists = async (d: Driver, name: string) =>
  (await d.get(`SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?`, [name])) !== null
const triggerSql = async (d: Driver, name: string) =>
  (await d.get<{ sql: string }>(`SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?`, [name]))?.sql

/** Every row of every v1 table (and the kv rows), by primary key. */
async function snapshotV1(d: Driver): Promise<Record<string, Record<string, unknown>[]>> {
  const out: Record<string, Record<string, unknown>[]> = {}
  for (const t of V1_TABLES) out[t] = await d.all(`SELECT * FROM "${t}" ORDER BY id`)
  out.kv = await d.all('SELECT key, value FROM kv ORDER BY key')
  return out
}

/** Schema objects (tables, indexes, triggers) other than the ones v2 is allowed to change. */
async function untouchedSchema(d: Driver) {
  return d.all(
    `SELECT type, name, tbl_name, sql FROM sqlite_master
      WHERE name NOT IN ('events', 'events_ai', 'events_au', 'events_ad')
        AND tbl_name <> 'pantry_items' AND name <> 'events_meal'
      ORDER BY type, name`
  )
}

/** A v1 household touching every v1 table and the awkward column shapes. Plain v1 SQL only. */
async function seedV1(d: Driver): Promise<void> {
  await d.exec(`
    INSERT INTO households (id, name, timezone, sleep_start, sleep_end, settings)
      VALUES ('h1', 'Home "quoted" é', 'Pacific/Auckland', '21:00', '06:30', '{"week_start":1,"nested":{"a":[1,2]}}');
    INSERT INTO members (id, household_id, name, role, color, sort_order) VALUES
      ('m1', 'h1', 'Ann', 'admin', '#f00', 0),
      ('m2', 'h1', 'Bo', 'child', '#0f0', 1),
      ('m3', 'h1', 'Cy', 'member', '#00f', 2);
    UPDATE members SET deleted_at = '2026-03-01T00:00:00.000Z' WHERE id = 'm3';

    -- A recurring series with exdates, an override of one occurrence, an
    -- all-day single, and a timed single owned by the soft-deleted member.
    INSERT INTO events (id, household_id, member_id, title, start_time, end_time, recurrence_rule, exdates, reminder_minutes)
      VALUES ('e1', 'h1', 'm2', 'Soccer', '2026-12-01T17:00:00', '2026-12-01T18:00:00', 'FREQ=WEEKLY;BYDAY=TU',
              '["2026-12-08T17:00:00","2026-12-15T17:00:00"]', 30);
    INSERT INTO events (id, household_id, member_id, title, start_time, end_time, recurrence_parent_id, original_start)
      VALUES ('e2', 'h1', 'm2', 'Soccer (moved)', '2026-12-22T18:00:00', '2026-12-22T19:00:00', 'e1', '2026-12-22T17:00:00');
    INSERT INTO events (id, household_id, title, start_time, all_day, description)
      VALUES ('e3', 'h1', 'Holiday', '2026-12-25T00:00:00', 1, 'line1
line2');
    INSERT INTO events (id, household_id, member_id, title, start_time, color_override, location)
      VALUES ('e4', 'h1', 'm3', 'Dentist', '2026-12-09T08:15:00', '#123456', 'Clinic');

    INSERT INTO tasks (id, household_id, assigned_member_id, title, star_value, recurrence, category)
      VALUES ('t1', 'h1', 'm2', 'Dishes', 3, 'daily', 'kitchen');
    INSERT INTO tasks (id, household_id, title) VALUES ('t2', 'h1', 'Unassigned');
    INSERT INTO task_completions (id, task_id, member_id, stars_earned, completed_at)
      VALUES ('c1', 't1', 'm2', 3, '2026-12-01T07:00:00.000Z');
    INSERT INTO task_completions (id, task_id, member_id, stars_earned) VALUES ('c2', NULL, 'm2', 5);

    INSERT INTO lists (id, household_id, name, is_default, sort_order) VALUES ('l1', 'h1', 'Groceries', 1, 0), ('l2', 'h1', 'Hardware', 0, 1);
    INSERT INTO list_items (id, list_id, text, checked, sort_order) VALUES ('li1', 'l1', 'Milk', 1, 0), ('li2', 'l1', 'Eggs', 0, 1), ('li3', 'l2', 'Nails', 0, 0);

    INSERT INTO recipes (id, household_id, title, ingredients, instructions, tags, source)
      VALUES ('r1', 'h1', 'Pancakes', '[{"name":"flour","qty":"2 cups"}]', '["Mix","Cook"]', '["breakfast"]', 'imported');
    INSERT INTO meals (id, household_id, date, meal_type, title, recipe_id) VALUES ('ml1', 'h1', '2026-12-06', 'breakfast', 'Pancakes', 'r1');
    INSERT INTO meals (id, household_id, date, meal_type, title) VALUES ('ml2', 'h1', '2026-12-06', 'dinner', 'Tacos');

    INSERT INTO rewards (id, household_id, title, star_cost, is_active) VALUES ('rw1', 'h1', 'Ice cream', 5, 1), ('rw2', 'h1', 'Old', 9, 0);
    INSERT INTO reward_redemptions (id, reward_id, member_id, stars_spent, status, approved_by) VALUES ('rd1', 'rw1', 'm2', 5, 'approved', 'm1');
    INSERT INTO reward_redemptions (id, reward_id, member_id, stars_spent) VALUES ('rd2', NULL, 'm2', 2);

    INSERT INTO notification_prefs (id, event_reminder_minutes, task_digest) VALUES ('device', 30, 0);
    INSERT INTO kv (key, value) VALUES ('onboarding_complete', '1'), ('current_member_id', 'm1');
  `)
  // Old timestamps everywhere, so any touch by the migration would show.
  for (const t of V1_TABLES) await d.run(`UPDATE "${t}" SET updated_at = ?`, [OLD])
  // Leave some pending sync work in the log, like a real device would have.
  await d.run(`DELETE FROM change_log WHERE seq % 3 = 0`)
}

/**
 * A database at exactly v1 with seeded data. Built from the shipped v1 schema
 * (testing/v1-schema.json), not from the current code's v1 step, so these
 * tests upgrade what devices really have.
 */
async function v1Database(location?: string): Promise<TestDb> {
  const d = track(openNodeDriver(location))
  await buildShippedV1(d)
  expect(await userVersion(d)).toBe(1)
  await seedV1(d)
  return d
}

// ---------------------------------------------------------------------------
// (a) fresh install
// ---------------------------------------------------------------------------

describe('schema v2 on a fresh database', () => {
  let db: TestDb
  beforeEach(async () => {
    db = track(openNodeDriver())
    await runMigrations(db, UP_TO_V2)
  })

  it('reaches user_version 2 with the pantry table, meal link and every trigger', async () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(2)
    expect(V2_STEP.name).toBe('pantry_and_meal_events')
    expect(await userVersion(db)).toBe(2)
    expect(await columns(db, 'pantry_items')).toEqual([
      'id', 'household_id', 'name', 'name_key', 'quantity', 'unit', 'category', 'expires_on', 'is_staple',
      'created_at', 'updated_at',
    ])
    expect((await columns(db, 'events')).at(-1)).toBe('meal_id')
    // event_members / task_members arrive in v4, albums / media in v5, ics_subscriptions in v8 and meal_series in v11; this database stops at v2.
    const later = ['event_members', 'task_members', 'albums', 'media', 'ics_subscriptions', 'meal_series']
    for (const table of SYNCED_TABLES.filter((t) => !later.includes(t))) {
      for (const s of ['ai', 'au', 'ad']) expect(await triggerSql(db, `${table}_${s}`), `${table}_${s}`).toBeTruthy()
    }
    expect(SYNCED_TABLES).toContain('pantry_items')
  })

  it('creates the partial expiry index and the unique partial meal index', async () => {
    const idx = await db.all<{ name: string; unique: number; partial: number }>(`PRAGMA index_list(pantry_items)`)
    expect(idx.find((i) => i.name === 'pantry_items_expiry')).toMatchObject({ unique: 0, partial: 1 })
    const expiryCols = (await db.all<{ name: string }>(`PRAGMA index_info(pantry_items_expiry)`)).map((c) => c.name)
    expect(expiryCols).toEqual(['household_id', 'expires_on'])
    // UNIQUE (household_id, name_key) is an autoindex on those two columns.
    const autos = idx.filter((i) => i.name.startsWith('sqlite_autoindex') && i.unique === 1)
    const autoCols = await Promise.all(
      autos.map(async (i) => (await db.all<{ name: string }>(`PRAGMA index_info("${i.name}")`)).map((c) => c.name))
    )
    expect(autoCols).toContainEqual(['household_id', 'name_key'])

    const evIdx = await db.all<{ name: string; unique: number; partial: number }>(`PRAGMA index_list(events)`)
    expect(evIdx.find((i) => i.name === 'events_meal')).toMatchObject({ unique: 1, partial: 1 })
    expect((await db.all<{ name: string }>(`PRAGMA index_info(events_meal)`)).map((c) => c.name)).toEqual(['meal_id'])
  })

  it('declares events.meal_id as a cascading reference to meals', async () => {
    const fks = await db.all<{ table: string; from: string; to: string; on_delete: string }>(`PRAGMA foreign_key_list(events)`)
    expect(fks).toContainEqual(expect.objectContaining({ table: 'meals', from: 'meal_id', to: 'id', on_delete: 'CASCADE' }))
    const pfks = await db.all<{ table: string; from: string; on_delete: string }>(`PRAGMA foreign_key_list(pantry_items)`)
    expect(pfks).toEqual([expect.objectContaining({ table: 'households', from: 'household_id', on_delete: 'CASCADE' })])
  })

  it('encodes and decodes pantry rows (is_staple boolean) and events.meal_id', async () => {
    expect(encodeRow('pantry_items', { name: 'Rice', is_staple: true, quantity: '2' })).toEqual({
      name: 'Rice',
      is_staple: 1,
      quantity: '2',
    })
    await db.exec(`INSERT INTO households (id, name) VALUES ('h1', 'Home')`)
    await db.run(`INSERT INTO pantry_items (id, household_id, name, name_key, is_staple) VALUES ('p1', 'h1', 'Rice', 'rice', 1)`)
    const p = decodeRow('pantry_items', (await db.get<Record<string, unknown>>(`SELECT * FROM pantry_items`))!)
    expect(p).toMatchObject({ id: 'p1', name: 'Rice', name_key: 'rice', is_staple: true, quantity: null, expires_on: null })
    await db.run(`INSERT INTO events (id, household_id, title, start_time) VALUES ('e1', 'h1', 'X', '2026-12-05T09:00:00')`)
    const e = decodeRow('events', (await db.get<Record<string, unknown>>(`SELECT * FROM events`))!)
    expect(e.meal_id).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// (b) (f) upgrade of a populated v1 database
// ---------------------------------------------------------------------------

describe('upgrading a populated v1 database to v2', () => {
  it('keeps every v1 row byte-for-byte, logs nothing and leaves the FK graph clean', async () => {
    const db = await v1Database()
    const before = await snapshotV1(db)
    const logBefore = await changeLog(db)
    const schemaBefore = await untouchedSchema(db)
    expect(logBefore.length).toBeGreaterThan(10)
    expect(await tableExists(db, 'pantry_items')).toBe(false)
    expect(await columns(db, 'events')).not.toContain('meal_id')

    expect(await runMigrations(db, UP_TO_V2)).toBe(2)
    expect(await userVersion(db)).toBe(2)

    const after = await snapshotV1(db)
    expect(after.events).toEqual(before.events.map((r) => ({ ...r, meal_id: null })))
    for (const t of [...V1_TABLES, 'kv']) {
      if (t === 'events') continue
      expect(after[t], t).toEqual(before[t])
    }
    for (const t of V1_TABLES) expect(after[t].length, t).toBeGreaterThan(0)
    expect(await changeLog(db)).toEqual(logBefore)
    expect(await untouchedSchema(db)).toEqual(schemaBefore)

    // (f)
    expect(await db.all('PRAGMA foreign_key_check')).toEqual([])
    expect(await db.get('PRAGMA integrity_check')).toEqual({ integrity_check: 'ok' })
    expect(await db.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 })
    expect(await db.get(`SELECT count(*) AS n FROM pantry_items`)).toEqual({ n: 0 })
  })

  it('logs new pantry items and meal-linked events after the upgrade', async () => {
    const db = await v1Database()
    await runMigrations(db, UP_TO_V2)
    const high = (await db.get<{ s: number }>('SELECT max(seq) AS s FROM change_log'))!.s

    await db.run(`INSERT INTO pantry_items (id, household_id, name, name_key, quantity, unit, expires_on)
                  VALUES ('p1', 'h1', 'Rice', 'rice', '1/2', 'kg', '2027-01-31')`)
    await db.run(`INSERT INTO events (id, household_id, title, start_time, meal_id)
                  VALUES ('em1', 'h1', 'Tacos', '2026-12-06T18:00:00', 'ml2')`)
    // An existing v1 event gets linked: the guard covers meal_id, so this is a real change.
    await db.run(`UPDATE events SET meal_id = 'ml1' WHERE id = 'e3'`)

    expect(
      await db.all(`SELECT table_name, row_id, op FROM change_log WHERE seq > ? ORDER BY seq`, [high])
    ).toEqual([
      { table_name: 'pantry_items', row_id: 'p1', op: 'I' },
      { table_name: 'events', row_id: 'em1', op: 'I' },
      { table_name: 'events', row_id: 'e3', op: 'U' },
    ])
    const e3 = await db.get<{ updated_at: string }>(`SELECT updated_at FROM events WHERE id = 'e3'`)
    expect(e3!.updated_at).not.toBe(OLD)
    const p1 = await db.get<{ created_at: string; updated_at: string; is_staple: number }>(
      `SELECT created_at, updated_at, is_staple FROM pantry_items WHERE id = 'p1'`
    )
    expect(p1).toMatchObject({ is_staple: 0 })
    expect(p1!.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    expect(await db.all('PRAGMA foreign_key_check')).toEqual([])
  })

  it('upgrades an on-disk v1 file across a close and reopen (as on the device)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'openslate-v2-'))
    try {
      const file = join(dir, 'openslate.db')
      const v1 = await v1Database(file)
      const before = await snapshotV1(v1)
      const logBefore = await changeLog(v1)
      v1.close()
      open.splice(open.indexOf(v1), 1)

      const reopened = track(openNodeDriver(file))
      expect(await userVersion(reopened)).toBe(1)
      expect(await runMigrations(reopened, UP_TO_V2)).toBe(2)
      reopened.close()
      open.splice(open.indexOf(reopened), 1)

      const again = track(openNodeDriver(file))
      expect(await userVersion(again)).toBe(2)
      expect(await runMigrations(again, UP_TO_V2)).toBe(2) // idempotent
      const after = await snapshotV1(again)
      expect(after.events).toEqual(before.events.map((r) => ({ ...r, meal_id: null })))
      expect(after.meals).toEqual(before.meals)
      expect(after.task_completions).toEqual(before.task_completions)
      expect(await changeLog(again)).toEqual(logBefore)
      expect(await again.all('PRAGMA foreign_key_check')).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// ---------------------------------------------------------------------------
// (c) (d) (e) behaviour of the new schema
// ---------------------------------------------------------------------------

describe('v2 constraints and cascades', () => {
  let db: TestDb
  beforeEach(async () => {
    db = await v1Database()
    await runMigrations(db, UP_TO_V2)
  })

  it('deleting a meal cascades to its linked event and logs a D for both', async () => {
    await db.run(`INSERT INTO events (id, household_id, title, start_time, meal_id) VALUES ('em1', 'h1', 'Tacos', '2026-12-06T18:00:00', 'ml2')`)
    const high = (await db.get<{ s: number }>('SELECT max(seq) AS s FROM change_log'))!.s
    await db.run(`DELETE FROM meals WHERE id = 'ml2'`)
    expect(await db.get(`SELECT id FROM events WHERE id = 'em1'`)).toBeNull()
    expect(await db.get(`SELECT count(*) AS n FROM events`)).toEqual({ n: 4 }) // the v1 events are untouched
    const ops = await db.all(`SELECT table_name, row_id, op FROM change_log WHERE seq > ? ORDER BY seq`, [high])
    expect(ops).toContainEqual({ table_name: 'events', row_id: 'em1', op: 'D' })
    expect(ops).toContainEqual({ table_name: 'meals', row_id: 'ml2', op: 'D' })
    expect(ops).toHaveLength(2)
  })

  it('meals.remove emits events as well as meals (the cascade deletes linked events)', async () => {
    await db.run(`INSERT INTO events (id, household_id, title, start_time, meal_id) VALUES ('em1', 'h1', 'Tacos', '2026-12-06T18:00:00', 'ml2')`)
    await new Promise((r) => setTimeout(r, 0))
    const seen: string[] = []
    const off = subscribe((t) => seen.push(t))
    try {
      expect(await createRepos(db).meals.remove('ml2')).toBe(true)
      await new Promise((r) => setTimeout(r, 0))
    } finally {
      off()
    }
    expect(seen).toEqual(expect.arrayContaining(['meals', 'events']))
    expect(await db.get(`SELECT id FROM events WHERE id = 'em1'`)).toBeNull()
  })

  it('deleting a recipe leaves the meal and its linked event in place', async () => {
    await db.run(`INSERT INTO events (id, household_id, title, start_time, meal_id) VALUES ('em1', 'h1', 'Pancakes', '2026-12-06T08:00:00', 'ml1')`)
    await db.run(`DELETE FROM recipes WHERE id = 'r1'`)
    expect(await db.get(`SELECT meal_id FROM events WHERE id = 'em1'`)).toEqual({ meal_id: 'ml1' })
  })

  it('links at most one event to a meal', async () => {
    const ins = `INSERT INTO events (id, household_id, title, start_time, meal_id) VALUES (?, 'h1', 'Tacos', '2026-12-06T18:00:00', ?)`
    await db.run(ins, ['em1', 'ml2'])
    await expect(db.run(ins, ['em2', 'ml2'])).rejects.toThrow(/UNIQUE/)
    // Unlinked events are unconstrained (partial index).
    await db.run(ins, ['em3', null])
    await db.run(ins, ['em4', null])
  })

  it('links only single events: never a recurring master or an override', async () => {
    // e1 is a recurring master, e2 an override of it, e3 a single all-day event.
    await expect(db.run(`UPDATE events SET meal_id = 'ml1' WHERE id = 'e1'`)).rejects.toThrow(/events_meal_single/)
    await expect(db.run(`UPDATE events SET meal_id = 'ml1' WHERE id = 'e2'`)).rejects.toThrow(/events_meal_single/)
    await expect(
      db.run(`INSERT INTO events (id, household_id, title, start_time, recurrence_rule, meal_id)
              VALUES ('x', 'h1', 'X', '2026-12-06T18:00:00', 'FREQ=DAILY', 'ml1')`)
    ).rejects.toThrow(/events_meal_single/)
    await db.run(`UPDATE events SET meal_id = 'ml1' WHERE id = 'e3'`)
    // A linked event cannot later be turned into a series or an override.
    await expect(db.run(`UPDATE events SET recurrence_rule = 'FREQ=DAILY' WHERE id = 'e3'`)).rejects.toThrow(/events_meal_single/)
    await expect(db.run(`UPDATE events SET recurrence_parent_id = 'e1' WHERE id = 'e3'`)).rejects.toThrow(/events_meal_single/)
    expect(await db.get(`SELECT meal_id, recurrence_rule FROM events WHERE id = 'e3'`)).toEqual({ meal_id: 'ml1', recurrence_rule: null })
  })

  it('rejects a meal_id that does not exist', async () => {
    await expect(
      db.run(`INSERT INTO events (id, household_id, title, start_time, meal_id) VALUES ('em1', 'h1', 'X', '2026-12-06T18:00:00', 'nope')`)
    ).rejects.toThrow(/FOREIGN KEY/)
  })

  it('keeps pantry names unique per household by name_key', async () => {
    const ins = `INSERT INTO pantry_items (id, household_id, name, name_key) VALUES (?, ?, ?, ?)`
    await db.run(ins, ['p1', 'h1', 'Rice', 'rice'])
    await expect(db.run(ins, ['p2', 'h1', 'RICE', 'rice'])).rejects.toThrow(/UNIQUE/)
    await db.run(ins, ['p3', 'h1', 'Brown rice', 'brown rice'])
    await expect(db.run(ins, ['p4', 'nope', 'Rice', 'rice'])).rejects.toThrow(/FOREIGN KEY/)
  })

  it('requires expires_on as YYYY-MM-DD (or NULL) and is_staple as 0/1', async () => {
    const ins = (id: string, expires: string | null, staple = 0) =>
      db.run(`INSERT INTO pantry_items (id, household_id, name, name_key, expires_on, is_staple) VALUES (?, 'h1', ?, ?, ?, ?)`, [
        id,
        id,
        id,
        expires,
        staple,
      ])
    for (const bad of ['2027-1-31', '2027/01/31', '2027-01-31T00:00:00', '20270131', 'soon', '']) {
      await expect(ins(`x${bad}`, bad), bad).rejects.toThrow(/CHECK/)
    }
    await expect(ins('staple2', null, 2)).rejects.toThrow(/CHECK/)
    await ins('ok', '2027-01-31', 1)
    await ins('ok-null', null)
    await expect(
      db.run(`INSERT INTO pantry_items (id, household_id, name_key) VALUES ('n', 'h1', 'n')`)
    ).rejects.toThrow(/NOT NULL/)
  })

  it('household delete cascades to pantry items and logs them', async () => {
    await db.run(`INSERT INTO pantry_items (id, household_id, name, name_key) VALUES ('p1', 'h1', 'Rice', 'rice')`)
    await db.run(`DELETE FROM households`)
    expect(await db.get(`SELECT count(*) AS n FROM pantry_items`)).toEqual({ n: 0 })
    expect(await db.get(`SELECT op FROM change_log WHERE table_name = 'pantry_items' ORDER BY seq DESC LIMIT 1`)).toEqual({
      op: 'D',
    })
  })

  it('the regenerated events guard covers meal_id; no-op updates still log nothing', async () => {
    const sql = await triggerSql(db, 'events_au')
    expect(sql).toContain('OLD."meal_id"')
    expect(sql).toContain('NEW."meal_id"')
    const pantry = await triggerSql(db, 'pantry_items_au')
    for (const col of await columns(db, 'pantry_items')) expect(pantry).toContain(`NEW."${col}"`)

    await db.run(`DELETE FROM change_log`)
    await db.run(`UPDATE events SET meal_id = NULL WHERE id = 'e3'`) // NULL -> NULL
    expect(await db.get(`SELECT updated_at FROM events WHERE id = 'e3'`)).toEqual({ updated_at: OLD })
    await db.run(`UPDATE events SET meal_id = 'ml1' WHERE id = 'e3'`)
    expect(await db.all(`SELECT row_id, op FROM change_log`)).toEqual([{ row_id: 'e3', op: 'U' }])
  })
})

// ---------------------------------------------------------------------------
// (g) interrupted migration
// ---------------------------------------------------------------------------

describe('an interrupted v2 migration', () => {
  async function expectStillV1(db: Driver, before: Awaited<ReturnType<typeof snapshotV1>>, logBefore: unknown[], au?: string) {
    expect(await userVersion(db)).toBe(1)
    expect(await tableExists(db, 'pantry_items')).toBe(false)
    expect(await columns(db, 'events')).not.toContain('meal_id')
    expect(await db.get(`SELECT name FROM sqlite_master WHERE name = 'events_meal'`)).toBeNull()
    expect(await triggerSql(db, 'events_au')).toBe(au)
    expect(await snapshotV1(db)).toEqual(before)
    expect(await changeLog(db)).toEqual(logBefore)
    expect(await db.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 })
  }

  it('rolls back a failure inside run (after the DDL and trigger rebuild) and can be retried', async () => {
    const db = await v1Database()
    const before = await snapshotV1(db)
    const logBefore = await changeLog(db)
    const au = await triggerSql(db, 'events_au')
    const failing: Migration = {
      ...V2_STEP,
      run: async (t) => {
        await V2_STEP.run!(t)
        await t.run(`INSERT INTO pantry_items (id, household_id, name, name_key) VALUES ('p', 'h1', 'x', 'x')`)
        throw new Error('power cut')
      },
    }
    await expect(runMigrations(db, [...V1_ONLY, failing])).rejects.toThrow(
      'Migration v2 (pantry_and_meal_events) failed: power cut'
    )
    await expectStillV1(db, before, logBefore, au)

    expect(await runMigrations(db, UP_TO_V2)).toBe(2)
    expect(await db.all('PRAGMA foreign_key_check')).toEqual([])
    expect(await changeLog(db)).toEqual(logBefore)
  })

  it('rolls back a failure in the SQL after the ADD COLUMN', async () => {
    const db = await v1Database()
    const before = await snapshotV1(db)
    const logBefore = await changeLog(db)
    const au = await triggerSql(db, 'events_au')
    const failing: Migration = { ...V2_STEP, sql: `${V2_STEP.sql}\nSELECT * FROM no_such_table;` }
    await expect(runMigrations(db, [...V1_ONLY, failing])).rejects.toThrow(/no_such_table/)
    await expectStillV1(db, before, logBefore, au)
  })
})
