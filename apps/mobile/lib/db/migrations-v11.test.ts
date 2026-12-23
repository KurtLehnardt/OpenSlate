/**
 * Schema v11 (meal planner depth: meals.extra_dishes, first_dish_id and
 * member_ids, and the meal_series table; docs/specs/meal-planner-depth.md,
 * section 6). Above all, the upgrade of existing databases: the owners' iPads
 * hold v10 data with real meals and will run this step on their next install,
 * so each upgrade starts from the SHIPPED schema of that version
 * (testing/vN-schema.json), not from the current code's steps, and every row,
 * kv key and change_log entry must come through unchanged. Everything runs
 * real SQL on node:sqlite with the device's pragmas. The backup side of v11 is
 * in backup-v11.test.ts.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Driver } from './driver'
import { MIGRATIONS, SCHEMA_VERSION, SYNCED_TABLES, runMigrations, v11MealRow, type Migration } from './migrations'
import { decodeRow } from './rows'
import { openNodeDriver } from './testing/node-driver'
import {
  V10_SCHEMA,
  V11_SCHEMA,
  buildShippedV1,
  buildShippedV4,
  buildShippedV9,
  buildShippedV10,
  schemaObjects,
  sha256,
} from './testing/v1-fixture'

const UP_TO_V10 = MIGRATIONS.filter((m) => m.v <= 10)
const UP_TO_V11 = MIGRATIONS.filter((m) => m.v <= 11)
const V11_STEP = MIGRATIONS.find((m) => m.v === 11)!

/** Every table with an id column at v10. */
const V10_TABLES = [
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

/** The v10 tables keyed otherwise than by id. */
const V10_KEYED = {
  kv: 'key',
  ics_feed_cache: 'subscription_id',
  sync_records: 'table_name, row_id',
  sync_quarantine: 'record_name',
} as const

const OLD = '2000-01-01T00:00:00.000Z'

/** What v11 gives a meal that predates it, as raw SQLite values. */
const V11_DEFAULTS = { extra_dishes: '[]', first_dish_id: null, member_ids: '[]' }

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
const ops = async (d: Driver) =>
  (await d.all<{ table_name: string; row_id: string; op: string }>('SELECT table_name, row_id, op FROM change_log ORDER BY seq')).map(
    (r) => `${r.table_name}:${r.row_id}:${r.op}`
  )
const tableExists = async (d: Driver, name: string) =>
  !!(await d.get(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`, [name]))
const columnNames = async (d: Driver, table: string) => (await d.all<{ name: string }>(`PRAGMA table_info("${table}")`)).map((c) => c.name)
const rootPage = async (d: Driver, name: string) =>
  (await d.get<{ rootpage: number }>(`SELECT rootpage FROM sqlite_master WHERE name = ?`, [name]))!.rootpage

/** Every row of every table the database has, kv, the feed cache and the sync tables included. */
async function snapshot(d: Driver): Promise<Record<string, Record<string, unknown>[]>> {
  const out: Record<string, Record<string, unknown>[]> = {}
  for (const t of V10_TABLES) if (await tableExists(d, t)) out[t] = await d.all(`SELECT * FROM "${t}" ORDER BY id`)
  for (const [t, key] of Object.entries(V10_KEYED)) if (await tableExists(d, t)) out[t] = await d.all(`SELECT * FROM "${t}" ORDER BY ${key}`)
  return out
}

async function schemaByName(d: Driver) {
  return d.all<{ type: string; name: string; tbl_name: string; sql: string | null }>(
    `SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name`
  )
}

const strip = (objs: { type: string; name: string; tbl_name: string; sha256: string | null }[]) =>
  objs.map(({ type, name, tbl_name, sha256: h }) => ({ type, name, tbl_name, sha256: h }))
const byName = (objs: { type: string; name: string; sha256: string | null }[]) =>
  Object.fromEntries(objs.map((o) => [`${o.type}:${o.name}`, o.sha256]))

/** A realistic household in plain SQL every version since v1 accepts. */
async function seedCommon(d: Driver): Promise<void> {
  await d.exec(`
    INSERT INTO households (id, name, timezone, settings) VALUES ('h1', 'Home "quoted" é', 'Pacific/Auckland', '{"week_start":1,"meal_plan":{"slots":["dinner"],"add_to_calendar":true}}');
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
    INSERT INTO rewards (id, household_id, title, star_cost) VALUES ('rw1', 'h1', 'Ice cream', 5);
    INSERT INTO reward_redemptions (id, reward_id, member_id, stars_spent, status, approved_by) VALUES
      ('rd1', 'rw1', 'm2', 5, 'approved', 'm1');
    INSERT INTO notification_prefs (id, event_reminder_minutes) VALUES ('device', 30);
    INSERT INTO kv (key, value) VALUES ('onboarding_complete', '1'), ('current_member_id', 'm1');
  `)
}

const LONG_TITLE = `Grandma's "famous" lasagne ${'with extra cheese, basil and a slow-cooked ragù '.repeat(40)}`.trim()
/** Titles as pasted text leaves them: padded, with a line break, a tab and a NEL (U+0085). None may be trimmed or cleaned. */
const PASTED_TITLES = {
  'ml-pad': '  Tacos  ',
  'ml-nl': 'Tacos\nand rice',
  'ml-tab': 'Rice\tbeans',
  'ml-nel': 'Soup\u0085bread ',
} as const

/**
 * Real-looking meals in plain SQL every version since v1 accepts: every
 * category, with and without a recipe (one whose recipe was deleted, so
 * SET NULL left it typed), long, blank and non-ASCII titles, several weeks.
 */
async function seedMeals(d: Driver): Promise<void> {
  await d.exec(`
    INSERT INTO recipes (id, household_id, title, tags) VALUES
      ('r1', 'h1', 'Chili', '["dinner"]'),
      ('r2', 'h1', 'Phở bò 🍜', '[]'),
      ('r3', 'h1', 'Overnight oats', '["breakfast","quick"]'),
      ('r4', 'h1', 'Soon deleted', '[]');
  `)
  await d.run(
    `INSERT INTO meals (id, household_id, date, meal_type, title, recipe_id, created_at, updated_at) VALUES
      ('ml1', 'h1', '2026-12-06', 'dinner', 'Chili', 'r1', '2026-11-30T09:00:00.000Z', '2026-11-30T09:00:00.000Z'),
      ('ml-b', 'h1', '2026-12-07', 'breakfast', 'Overnight oats', 'r3', '2026-11-30T09:00:01.000Z', '2026-12-01T07:00:00.000Z'),
      ('ml-l', 'h1', '2026-12-07', 'lunch', 'Leftover chili', NULL, '2026-11-30T09:00:02.000Z', '2026-11-30T09:00:02.000Z'),
      ('ml-d', 'h1', '2026-12-07', 'dinner', 'Phở bò 🍜 "special"', 'r2', '2026-11-30T09:00:03.000Z', '2026-11-30T09:00:03.000Z'),
      ('ml-s', 'h1', '2026-12-07', 'snack', 'Äpfel & Käse, 日本茶, شاي, 👩‍👧‍👦 é', NULL, '2026-11-30T09:00:04.000Z', '2026-11-30T09:00:04.000Z'),
      ('ml-long', 'h1', '2026-12-08', 'dinner', ?, NULL, '2026-11-30T09:00:05.000Z', '2026-11-30T09:00:05.000Z'),
      ('ml-blank', 'h1', '2026-12-09', 'lunch', '', NULL, '2026-11-30T09:00:06.000Z', '2026-11-30T09:00:06.000Z'),
      ('ml-gone', 'h1', '2026-12-10', 'dinner', 'Soon deleted', 'r4', '2026-11-30T09:00:07.000Z', '2026-11-30T09:00:07.000Z'),
      ('ml-past', 'h1', '2025-01-31', 'breakfast', 'Pancakes', NULL, '2025-01-30T09:00:00.000Z', '2025-01-30T09:00:00.000Z')`,
    [LONG_TITLE]
  )
  await d.run(
    `INSERT INTO meals (id, household_id, date, meal_type, title, created_at, updated_at) VALUES
      ('ml-pad', 'h1', '2026-12-11', 'dinner', ?, '2026-11-30T09:00:08.000Z', '2026-11-30T09:00:08.000Z'),
      ('ml-nl', 'h1', '2026-12-11', 'lunch', ?, '2026-11-30T09:00:09.000Z', '2026-11-30T09:00:09.000Z'),
      ('ml-tab', 'h1', '2026-12-11', 'breakfast', ?, '2026-11-30T09:00:10.000Z', '2026-11-30T09:00:10.000Z'),
      ('ml-nel', 'h1', '2026-12-11', 'snack', ?, '2026-11-30T09:00:11.000Z', '2026-11-30T09:00:11.000Z')`,
    [PASTED_TITLES['ml-pad'], PASTED_TITLES['ml-nl'], PASTED_TITLES['ml-tab'], PASTED_TITLES['ml-nel']]
  )
  await d.run(`DELETE FROM recipes WHERE id = 'r4'`)
}

/**
 * Calendar events linked to meals (v2 on), with times and a title the family
 * edited on the calendar, and, from v4, members.
 */
async function seedMealEvents(d: Driver, version: number): Promise<void> {
  await d.exec(`
    INSERT INTO events (id, household_id, member_id, title, start_time, end_time, meal_id) VALUES
      ('ev-d', 'h1', NULL, 'Phở bò 🍜 "special"', '2026-12-07T18:30:00', '2026-12-07T19:20:00', 'ml-d'),
      ('ev-b', 'h1', 'm2', 'Breakfast before school!', '2026-12-07T07:05:00', '2026-12-07T07:40:00', 'ml-b'),
      ('ev-long', 'h1', NULL, 'Lasagne', '2026-12-08T17:45:00', NULL, 'ml-long');
  `)
  if (version >= 4) {
    await d.exec(`
      INSERT INTO event_members (id, event_id, member_id) VALUES ('em-b2', 'ev-b', 'm2'), ('em-b1', 'ev-b', 'm1'), ('em-d1', 'ev-d', 'm1');
    `)
  }
}

/** The owner's iPad: exactly the shipped v10 schema, with a year of real-looking data and a change log. */
async function v10Database(location?: string): Promise<TestDb> {
  const d = track(openNodeDriver(location))
  await buildShippedV10(d)
  expect(await userVersion(d)).toBe(10)
  expect(await tableExists(d, 'meal_series')).toBe(false)
  await seedCommon(d)
  await seedMeals(d)
  await seedMealEvents(d, 10)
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
    INSERT INTO ics_subscriptions (id, household_id, url, name, color, member_ids) VALUES ('s1', 'h1', 'https://cal.example.com/feed.ics', 'School', '#336699', '["m2"]');
    INSERT INTO ics_feed_cache (subscription_id, last_error) VALUES ('s1', 'offline');
    INSERT INTO kv (key, value) VALUES ('time_format', '24h'), ('theme_mode', 'dark'), ('sync.status', '{"paused":null}');
    INSERT INTO sync_records (table_name, row_id, change_tag, system_fields, stamp) VALUES ('meals', 'ml-d', 'tag1', 'sf', '2026-12-01T00:00:00.000Z|dev');
    INSERT INTO sync_quarantine (record_name, table_name, row_id, reason, shape, stamp, change_tag, system_fields, data, first_seen_at)
      VALUES ('meals:q1', 'meals', 'q1', 'invalid', 1, 's', 't', 'sf', '{}', '2026-12-01T00:00:00.000Z');
  `)
  for (const t of V10_TABLES) await d.run(`UPDATE "${t}" SET updated_at = ?`, [OLD])
  // Some entries pushed and acknowledged, the rest still pending (sync is off on the owner's iPad, so all are).
  await d.run(`DELETE FROM change_log WHERE seq % 3 = 0`)
  return d
}

const freshV11 = async () => {
  const d = track(openNodeDriver())
  await runMigrations(d, UP_TO_V11)
  return d
}

async function expectHealthyV11(d: Driver): Promise<void> {
  expect(await userVersion(d)).toBe(11)
  expect(await d.all('PRAGMA foreign_key_check')).toEqual([])
  expect(await d.get('PRAGMA integrity_check')).toEqual({ integrity_check: 'ok' })
  expect(await d.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 })
}

// ---------------------------------------------------------------------------
// golden schemas
// ---------------------------------------------------------------------------

describe('v11 golden schema', () => {
  it('the fixture is self-consistent (each sha256 matches its SQL)', () => {
    expect(V11_SCHEMA.userVersion).toBe(11)
    for (const o of V11_SCHEMA.objects) expect(o.sha256, o.name).toBe(o.sql === null ? null : sha256(o.sql))
  })

  it("the current code's steps up to v10 still produce exactly the v10 sqlite_master", async () => {
    const d = track(openNodeDriver())
    expect(await runMigrations(d, UP_TO_V10)).toBe(10)
    expect(strip(await schemaObjects(d))).toEqual(strip(V10_SCHEMA.objects))
  })

  it('a fresh install produces exactly the v11 golden sqlite_master', async () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(11)
    expect(V11_STEP.name).toBe('meal_planner_depth')
    // No rebuild: three ADD COLUMNs and one CREATE TABLE, with foreign keys on.
    expect(V11_STEP.fkOff).toBeUndefined()
    expect(V11_STEP.run).toBeTypeOf('function')
    const d = await freshV11()
    expect(strip(await schemaObjects(d))).toEqual(strip(V11_SCHEMA.objects))
  })

  it('v11 adds meal_series with its indexes and triggers, changes only the meals table and its update trigger, and removes nothing', () => {
    const v10 = byName(V10_SCHEMA.objects)
    const v11 = byName(V11_SCHEMA.objects)
    expect(Object.keys(v11).filter((k) => !(k in v10)).sort()).toEqual([
      'index:meal_series_household',
      'index:meal_series_recipe',
      'index:meal_series_split',
      'index:sqlite_autoindex_meal_series_1',
      'table:meal_series',
      'trigger:meal_series_ad',
      'trigger:meal_series_ai',
      'trigger:meal_series_au',
    ])
    expect(Object.keys(v10).filter((k) => !(k in v11))).toEqual([])
    // meals_ai and meals_ad are regenerated with the same text; meals_au's guard now lists the new columns.
    expect(Object.keys(v10).filter((k) => v11[k] !== v10[k]).sort()).toEqual(['table:meals', 'trigger:meals_au'])
  })

  it('the meals natural key, its recipe index and the meal-event link are unchanged', async () => {
    const d = await freshV11()
    const unique = await d.all<{ name: string; unique: number; origin: string }>(`PRAGMA index_list(meals)`)
    expect(unique.filter((i) => i.unique === 1 && i.origin !== 'pk').map((i) => i.name)).toEqual(['sqlite_autoindex_meals_2'])
    expect((await d.all<{ name: string }>(`PRAGMA index_info(sqlite_autoindex_meals_2)`)).map((c) => c.name)).toEqual([
      'household_id',
      'date',
      'meal_type',
    ])
    const v10 = byName(V10_SCHEMA.objects)
    const v11 = byName(V11_SCHEMA.objects)
    for (const k of ['index:meals_recipe', 'index:events_meal', 'table:events', 'trigger:events_au']) expect(v11[k], k).toBe(v10[k])
    // meal_series has no natural key: its only unique index is the primary key's.
    const seriesUnique = await d.all<{ name: string; unique: number; origin: string }>(`PRAGMA index_list(meal_series)`)
    expect(seriesUnique.filter((i) => i.unique === 1).map((i) => i.origin)).toEqual(['pk'])
  })

  it('meal_series is a synced table after its parents, with no foreign key on split_from', async () => {
    expect(SYNCED_TABLES.indexOf('meal_series')).toBeGreaterThan(SYNCED_TABLES.indexOf('households'))
    expect(SYNCED_TABLES.indexOf('meal_series')).toBeGreaterThan(SYNCED_TABLES.indexOf('recipes'))
    const d = await freshV11()
    const fks = await d.all<{ table: string; from: string; on_delete: string }>(`PRAGMA foreign_key_list(meal_series)`)
    expect(fks.map((f) => [f.from, f.table, f.on_delete]).sort()).toEqual([
      ['household_id', 'households', 'CASCADE'],
      ['recipe_id', 'recipes', 'SET NULL'],
    ])
    expect(await columnNames(d, 'meal_series')).toEqual([
      'id', 'household_id', 'meal_type', 'title', 'recipe_id', 'first_dish_id', 'extra_dishes', 'member_ids',
      'recurrence', 'start_date', 'end_date', 'skip_dates', 'split_from', 'created_at', 'updated_at',
    ])
  })
})

// ---------------------------------------------------------------------------
// the owner's iPad: a populated shipped v10 database
// ---------------------------------------------------------------------------

describe("upgrading the owner's populated v10 database to v11", () => {
  it('keeps every row, kv key and change_log entry; meals gain only the three columns, at their defaults; no timestamp moves', async () => {
    const db = await v10Database()
    const before = await snapshot(db)
    const logBefore = await changeLog(db)
    expect(logBefore.length).toBeGreaterThan(10)
    expect(before.meals).toHaveLength(13)

    expect(await runMigrations(db, UP_TO_V11)).toBe(11)
    await expectHealthyV11(db)

    const after = await snapshot(db)
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort())
    for (const t of Object.keys(before)) {
      // A migrated meal equals the exported row function's output for the same row (the house rule).
      expect(after[t], t).toEqual(t === 'meals' ? before.meals.map((r) => v11MealRow(r)) : before[t])
    }
    for (const t of V10_TABLES) for (const r of after[t]) expect(r.updated_at, `${t}.${String(r.id)}`).toBe(OLD)
    expect(await changeLog(db)).toEqual(logBefore)
    expect(await db.all('SELECT * FROM meal_series')).toEqual([])
  })

  it('every existing meal reads as one dish for the whole family: extra_dishes and member_ids [], first_dish_id NULL', async () => {
    const db = await v10Database()
    const before = await db.all<Record<string, unknown>>('SELECT * FROM meals ORDER BY id')
    await runMigrations(db, UP_TO_V11)
    const rows = await db.all<Record<string, unknown>>('SELECT * FROM meals ORDER BY id')
    expect(rows.map((r) => r.id)).toEqual(before.map((r) => r.id))
    for (const [i, r] of rows.entries()) {
      expect(r, String(r.id)).toMatchObject(V11_DEFAULTS)
      expect(r, String(r.id)).toEqual({ ...before[i], ...V11_DEFAULTS })
      expect(decodeRow('meals', r), String(r.id)).toMatchObject({ extra_dishes: [], first_dish_id: null, member_ids: [] })
    }
    // Long, blank and non-ASCII titles, recipes and the deleted recipe's NULL come through byte for byte.
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]))
    expect(byId['ml-long'].title).toBe(LONG_TITLE)
    expect(byId['ml-blank'].title).toBe('')
    expect(byId['ml-s'].title).toBe('Äpfel & Käse, 日本茶, شاي, 👩‍👧‍👦 é')
    expect(byId['ml-d']).toMatchObject({ title: 'Phở bò 🍜 "special"', recipe_id: 'r2' })
    expect(byId['ml-gone'].recipe_id).toBeNull()
    for (const [id, title] of Object.entries(PASTED_TITLES)) expect(byId[id].title, id).toBe(title)
    expect(new Set(rows.map((r) => r.meal_type))).toEqual(new Set(['breakfast', 'lunch', 'dinner', 'snack']))
  })

  it('every linked event keeps its meal, edited times, title and members; deleting a meal still takes its event (logged)', async () => {
    const db = await v10Database()
    const events = await db.all('SELECT * FROM events WHERE meal_id IS NOT NULL ORDER BY id')
    const members = await db.all('SELECT * FROM event_members ORDER BY id')
    expect(events).toHaveLength(3)
    await runMigrations(db, UP_TO_V11)
    expect(await db.all('SELECT * FROM events WHERE meal_id IS NOT NULL ORDER BY id')).toEqual(events)
    expect(await db.all('SELECT * FROM event_members ORDER BY id')).toEqual(members)
    expect(
      await db.all(`SELECT e.id, m.id AS meal FROM events e JOIN meals m ON m.id = e.meal_id ORDER BY e.id`)
    ).toEqual([
      { id: 'ev-b', meal: 'ml-b' },
      { id: 'ev-d', meal: 'ml-d' },
      { id: 'ev-long', meal: 'ml-long' },
    ])
    expect(await db.all('PRAGMA foreign_key_check')).toEqual([])

    await db.run('DELETE FROM change_log')
    await db.run(`DELETE FROM meals WHERE id = 'ml-b'`)
    expect(await db.get(`SELECT id FROM events WHERE id = 'ev-b'`)).toBeNull()
    expect((await ops(db)).sort()).toEqual(['event_members:em-b1:D', 'event_members:em-b2:D', 'events:ev-b:D', 'meals:ml-b:D'])
  })

  it('does not rebuild meals (same root page), and ends with exactly the v11 golden schema and that of a fresh install', async () => {
    const db = await v10Database()
    const page = await rootPage(db, 'meals')
    await runMigrations(db, UP_TO_V11)
    expect(await rootPage(db, 'meals')).toBe(page)
    expect(byName(await schemaObjects(db))).toEqual(byName(V11_SCHEMA.objects))
    expect(await schemaByName(db)).toEqual(await schemaByName(await freshV11()))
  })

  it('the triggers still log after the upgrade, and the meals guard covers the new columns', async () => {
    const db = await v10Database()
    await runMigrations(db, UP_TO_V11)
    await db.run('DELETE FROM change_log')
    const updatedAt = async (id: string) => (await db.get<{ updated_at: string }>('SELECT updated_at FROM meals WHERE id = ?', [id]))!.updated_at

    // An update of only extra_dishes logs a U and moves updated_at.
    const dishes = JSON.stringify([{ id: 'd2', title: 'Spring rolls', recipe_id: null }, { id: 'd3', title: 'Chili', recipe_id: 'r1' }])
    await db.run(`UPDATE meals SET extra_dishes = ? WHERE id = 'ml-d'`, [dishes])
    expect(await ops(db)).toEqual(['meals:ml-d:U'])
    expect(await updatedAt('ml-d')).not.toBe(OLD)

    // The same value again is a no-op: nothing logged, nothing touched.
    const stamp = await updatedAt('ml-d')
    await db.run(`UPDATE meals SET extra_dishes = ? WHERE id = 'ml-d'`, [dishes])
    expect(await ops(db)).toEqual(['meals:ml-d:U'])
    expect(await updatedAt('ml-d')).toBe(stamp)

    // Only member_ids, only first_dish_id: each a U that moves updated_at.
    await db.run(`UPDATE meals SET member_ids = '["m2"]' WHERE id = 'ml-l'`)
    await db.run(`UPDATE meals SET first_dish_id = 'd9' WHERE id = 'ml-s'`)
    expect(await ops(db)).toEqual(['meals:ml-d:U', 'meals:ml-l:U', 'meals:ml-s:U'])
    expect(await updatedAt('ml-l')).not.toBe(OLD)
    expect(await updatedAt('ml-s')).not.toBe(OLD)

    // The old columns and the other tables log as before.
    await db.run(`UPDATE meals SET title = 'Chili con carne' WHERE id = 'ml1'`)
    await db.run(`UPDATE lists SET name = 'Food' WHERE id = 'l1'`)
    await db.run(`INSERT INTO list_items (id, list_id, text) VALUES ('li2', 'l1', 'Eggs')`)
    await db.run(`UPDATE events SET start_time = '2026-12-07T18:45:00' WHERE id = 'ev-d'`)
    expect((await ops(db)).slice(3)).toEqual(['meals:ml1:U', 'lists:l1:U', 'list_items:li2:I', 'events:ev-d:U'])
  })

  it('meal_series inserts, updates and deletes are logged; a household delete cascades to it, a recipe delete clears its link', async () => {
    const db = await v10Database()
    await runMigrations(db, UP_TO_V11)
    await db.run('DELETE FROM change_log')
    await db.run(
      `INSERT INTO meal_series (id, household_id, meal_type, title, recipe_id, extra_dishes, member_ids, recurrence, start_date, created_at, updated_at)
       VALUES ('ms1', 'h1', 'dinner', 'Taco night', 'r1', '[{"id":"d2","title":"Rice","recipe_id":null}]', '["m1","m2"]',
               'RRULE:FREQ=WEEKLY;BYDAY=TU', '2026-12-01', ?, ?)`,
      [OLD, OLD]
    )
    await db.run(
      `INSERT INTO meal_series (id, household_id, meal_type, title, recurrence, start_date, split_from) VALUES ('ms2', 'h1', 'breakfast', 'Oatmeal', 'RRULE:FREQ=DAILY', '2026-12-15', 'ms1')`
    )
    await db.run(`UPDATE meal_series SET skip_dates = '["2026-12-08"]' WHERE id = 'ms1'`)
    expect((await db.get<{ updated_at: string }>(`SELECT updated_at FROM meal_series WHERE id = 'ms1'`))!.updated_at).not.toBe(OLD)
    // The same value again: no-op.
    await db.run(`UPDATE meal_series SET skip_dates = '["2026-12-08"]' WHERE id = 'ms1'`)
    await db.run(`DELETE FROM meal_series WHERE id = 'ms2'`)
    expect(await ops(db)).toEqual(['meal_series:ms1:I', 'meal_series:ms2:I', 'meal_series:ms1:U', 'meal_series:ms2:D'])

    // A recipe delete nulls the series' link (ON DELETE SET NULL), logged as an update.
    await db.run('DELETE FROM change_log')
    await db.run(`DELETE FROM meals WHERE recipe_id = 'r1'`)
    await db.run('DELETE FROM change_log')
    await db.run(`DELETE FROM recipes WHERE id = 'r1'`)
    expect((await db.get(`SELECT recipe_id FROM meal_series WHERE id = 'ms1'`))).toEqual({ recipe_id: null })
    expect((await ops(db)).sort()).toEqual(['meal_series:ms1:U', 'recipes:r1:D'])

    // Deleting the household cascades to its series, each logged.
    await db.run('DELETE FROM change_log')
    await db.run(`DELETE FROM households WHERE id = 'h1'`)
    expect(await db.all('SELECT * FROM meal_series')).toEqual([])
    expect(await ops(db)).toContain('meal_series:ms1:D')
  })

  it('upgrades an on-disk v10 file across a close and reopen (as on the device), idempotently', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'openslate-v10-'))
    try {
      const file = join(dir, 'openslate.db')
      const v10 = await v10Database(file)
      const before = await snapshot(v10)
      const logBefore = await changeLog(v10)
      untrack(v10)

      const reopened = track(openNodeDriver(file))
      expect(await userVersion(reopened)).toBe(10)
      expect(await runMigrations(reopened, UP_TO_V11)).toBe(11)
      untrack(reopened)

      const again = track(openNodeDriver(file))
      expect(await runMigrations(again, UP_TO_V11)).toBe(11) // idempotent
      await expectHealthyV11(again)
      const after = await snapshot(again)
      for (const t of Object.keys(before)) expect(after[t], t).toEqual(t === 'meals' ? before.meals.map((r) => v11MealRow(r)) : before[t])
      expect(await changeLog(again)).toEqual(logBefore)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('an empty v10 database (onboarding not finished) upgrades cleanly', async () => {
    const d = track(openNodeDriver())
    await buildShippedV10(d)
    expect(await runMigrations(d, UP_TO_V11)).toBe(11)
    await expectHealthyV11(d)
  })
})

describe('older chains reach v11 with every meal kept', () => {
  for (const [label, build, version] of [
    ['v1', buildShippedV1, 1],
    ['v4', buildShippedV4, 4],
    ['v9', buildShippedV9, 9],
  ] as const) {
    it(`a populated shipped ${label} database reaches v11 with every column of every meal and linked event kept`, async () => {
      const d = track(openNodeDriver())
      await build(d)
      await seedCommon(d)
      await seedMeals(d)
      if (version >= 2) await seedMealEvents(d, version)
      const meals = await d.all<Record<string, unknown>>('SELECT * FROM meals ORDER BY id')
      const events = await d.all<Record<string, unknown>>('SELECT * FROM events ORDER BY id')
      const logBefore = await changeLog(d)

      expect(await runMigrations(d, UP_TO_V11)).toBe(11)
      await expectHealthyV11(d)

      const after = await d.all<Record<string, unknown>>('SELECT * FROM meals ORDER BY id')
      expect(after).toHaveLength(meals.length)
      for (const [i, m] of meals.entries()) {
        // Every column the meal had is unchanged, and the v11 columns are at their defaults.
        expect(after[i], String(m.id)).toMatchObject(m)
        expect(after[i], String(m.id)).toMatchObject(V11_DEFAULTS)
      }
      const eventsAfter = await d.all<Record<string, unknown>>('SELECT * FROM events ORDER BY id')
      for (const [i, e] of events.entries()) expect(eventsAfter[i], String(e.id)).toMatchObject(e)
      if (version >= 2) expect(eventsAfter.filter((e) => e.meal_id !== null)).toHaveLength(3)
      expect(await changeLog(d)).toEqual(logBefore)
      expect(await schemaByName(d)).toEqual(await schemaByName(await freshV11()))
    })
  }
})

describe('an interrupted v11 migration', () => {
  it('rolls back a failure after the first ADD COLUMN, then succeeds on the next launch', async () => {
    const db = await v10Database()
    const before = await snapshot(db)
    const logBefore = await changeLog(db)
    const schema = await schemaByName(db)
    const failing: Migration = { ...V11_STEP, sql: `${V11_STEP.sql}\nSELECT * FROM no_such_table;` }
    await expect(runMigrations(db, [...UP_TO_V10, failing])).rejects.toThrow(/Migration v11 \(meal_planner_depth\) failed: .*no_such_table/)
    expect(await userVersion(db)).toBe(10)
    expect(await schemaByName(db)).toEqual(schema)
    expect(await columnNames(db, 'meals')).not.toContain('extra_dishes')
    expect(await tableExists(db, 'meal_series')).toBe(false)
    expect(await snapshot(db)).toEqual(before)
    expect(await changeLog(db)).toEqual(logBefore)

    expect(await runMigrations(db, UP_TO_V11)).toBe(11)
    await expectHealthyV11(db)
    expect((await snapshot(db)).meals).toEqual(before.meals.map((r) => v11MealRow(r)))
  })
})

// ---------------------------------------------------------------------------
// constraints
// ---------------------------------------------------------------------------

describe('the v11 constraints', () => {
  async function withHousehold(): Promise<TestDb> {
    const d = await freshV11()
    await seedCommon(d)
    await seedMeals(d)
    return d
  }
  const series = (cols: Record<string, string | null>) => {
    const row = { id: 'ms', household_id: 'h1', meal_type: 'dinner', title: 'Tacos', recurrence: 'RRULE:FREQ=DAILY', start_date: '2026-12-01', ...cols }
    const names = Object.keys(row)
    return [`INSERT INTO meal_series (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, Object.values(row)] as const
  }

  it.each([
    ['extra_dishes', '{}'],
    ['extra_dishes', 'not json'],
    ['extra_dishes', null],
    ['member_ids', '"m1"'],
    ['member_ids', '[1,'],
    ['member_ids', null],
  ])('meals.%s refuses %s', async (col, value) => {
    const d = await withHousehold()
    await expect(d.run(`UPDATE meals SET ${col} = ? WHERE id = 'ml1'`, [value])).rejects.toThrow(/CHECK|NOT NULL/)
  })

  it('meals accept JSON arrays and any first_dish_id; an insert without the new columns gets the defaults', async () => {
    const d = await withHousehold()
    await d.run(`UPDATE meals SET extra_dishes = '[{"id":"d2","title":"Rice","recipe_id":null}]', member_ids = '[]', first_dish_id = 'd1' WHERE id = 'ml1'`)
    await d.run(`INSERT INTO meals (id, household_id, date, meal_type, title) VALUES ('ml-new', 'h1', '2026-12-20', 'lunch', 'Soup')`)
    expect(await d.get(`SELECT extra_dishes, first_dish_id, member_ids FROM meals WHERE id = 'ml-new'`)).toEqual(V11_DEFAULTS)
  })

  it.each([
    ['an unknown category', { meal_type: 'brunch' }],
    ['a rule that is not an RRULE: line', { recurrence: 'FREQ=DAILY' }],
    ['a rule over 200 characters', { recurrence: `RRULE:FREQ=WEEKLY;BYDAY=${'TU,'.repeat(70)}TU` }],
    ['a start date of another shape', { start_date: '2026-12-1' }],
    ['no start date', { start_date: null }],
    ['an end date of another shape', { end_date: '20261231' }],
    ['an end before the start', { end_date: '2026-11-30' }],
    ['skipped days that are not an array', { skip_dates: '"2026-12-02"' }],
    ['dishes that are not an array', { extra_dishes: '{"id":"d2"}' }],
    ['members that are not an array', { member_ids: 'm1' }],
    ['no title', { title: null }],
    ['an unknown household', { household_id: 'h9' }],
    ['an unknown recipe', { recipe_id: 'r9' }],
  ])('meal_series refuses %s', async (_label, cols) => {
    const d = await withHousehold()
    const [sql, params] = series(cols)
    await expect(d.run(sql, params)).rejects.toThrow(/CHECK|NOT NULL|FOREIGN KEY/)
  })

  it('meal_series accepts a full row; split_from is a soft reference that may name a series that is gone', async () => {
    const d = await withHousehold()
    const [sql, params] = series({
      recipe_id: 'r1',
      first_dish_id: 'd1',
      extra_dishes: '[{"id":"d2","title":"Rice","recipe_id":"r3"}]',
      member_ids: '["m1"]',
      recurrence: 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,FR;WKST=SU',
      end_date: '2026-12-01',
      skip_dates: '["2026-12-01"]',
      split_from: 'a-root-that-was-deleted',
    })
    await d.run(sql, params)
    expect(await d.get(`SELECT * FROM meal_series WHERE id = 'ms'`)).toMatchObject({ split_from: 'a-root-that-was-deleted', end_date: '2026-12-01' })
    expect(await d.all('PRAGMA foreign_key_check')).toEqual([])
    expect(await d.get(`SELECT extra_dishes, member_ids, skip_dates FROM meal_series WHERE id = 'ms'`)).toEqual({
      extra_dishes: '[{"id":"d2","title":"Rice","recipe_id":"r3"}]',
      member_ids: '["m1"]',
      skip_dates: '["2026-12-01"]',
    })
    const [sql2, params2] = series({ id: 'ms-defaults' })
    await d.run(sql2, params2)
    expect(await d.get(`SELECT first_dish_id, extra_dishes, member_ids, end_date, skip_dates, split_from FROM meal_series WHERE id = 'ms-defaults'`)).toEqual({
      first_dish_id: null,
      extra_dishes: '[]',
      member_ids: '[]',
      end_date: null,
      skip_dates: '[]',
      split_from: null,
    })
  })
})
