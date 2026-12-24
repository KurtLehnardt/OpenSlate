/**
 * Schema v11 backups (docs/specs/meal-planner-depth.md 6.4): format 11 carries
 * the meals dish and member columns and meal_series (the repeating meals);
 * a backup of format 1 to 10 restores exactly as an upgraded device reads
 * (one dish per meal, for the whole family, and no repeats); and the row
 * validator, shared by restore and household sync, checks every limit of 5.6
 * on the new columns.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Driver } from './driver'
import { runMigrations, v11MealRow } from './migrations'
import { openNodeDriver } from './testing/node-driver'
import { buildShippedV1, buildShippedV10 } from './testing/v1-fixture'

vi.mock('react-native-get-random-values', () => ({}))
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))

const { BACKUP_FORMAT, BACKUP_TABLES, BACKUP_UPGRADES, BackupError, assertRestorable, exportBackup, exportJson, importBackup, validateBackup, validateRow } =
  await import('./backup')
const { columnsOf, MAX_DISH_TITLE_CHARS, MAX_EXTRA_DISHES, MAX_MEAL_ID_CHARS, MAX_MEAL_MEMBERS, MAX_SKIP_DATES, mealRepeatProblem } = await import('./row-validator')
const { SCHEMA_VERSION } = await import('./migrations')

let db: ReturnType<typeof openNodeDriver>
const others: ReturnType<typeof openNodeDriver>[] = []
beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
})
afterEach(() => {
  db.close()
  for (const d of others.splice(0)) d.close()
})

async function freshDb(): Promise<ReturnType<typeof openNodeDriver>> {
  const d = openNodeDriver()
  others.push(d)
  await runMigrations(d)
  return d
}

const SETTINGS = JSON.stringify({
  week_start: 0,
  meal_plan: { slots: ['dinner'], categories: { snack: { name: 'Dessert', color: 'raspberry' }, breakfast: { hidden: true } } },
})

/** A household in plain SQL that every version since v1 accepts. */
async function seedHousehold(d: Driver, prefix = ''): Promise<void> {
  const id = (s: string) => `${prefix}${s}`
  await d.run(`INSERT INTO households (id, name, timezone, settings) VALUES (?, 'Home', 'America/Denver', ?)`, [id('h1'), SETTINGS])
  await d.run(`INSERT INTO members (id, household_id, name, role, color) VALUES (?, ?, 'Ann', 'admin', '#f00'), (?, ?, 'Bo', 'child', '#0f0')`, [
    id('m1'),
    id('h1'),
    id('m2'),
    id('h1'),
  ])
  await d.run(`INSERT INTO recipes (id, household_id, title) VALUES (?, ?, 'Chili'), (?, ?, 'Rice')`, [id('r1'), id('h1'), id('r2'), id('h1')])
  await d.run(
    `INSERT INTO meals (id, household_id, date, meal_type, title, recipe_id, created_at, updated_at) VALUES
      (?, ?, '2026-12-01', 'dinner', 'Chili', ?, '2026-11-01T00:00:00.000Z', '2026-11-02T00:00:00.000Z'),
      (?, ?, '2026-12-02', 'snack', 'Äpfel 🍎', NULL, '2026-11-01T00:00:01.000Z', '2026-11-01T00:00:01.000Z')`,
    [id('ml1'), id('h1'), id('r1'), id('ml2'), id('h1')]
  )
  await d.run(`INSERT INTO kv (key, value) VALUES ('current_member_id', ?)`, [id('m1')])
}

const DISHES = [
  { id: 'd2', title: 'Rice', recipe_id: 'r2' },
  { id: 'd3', title: 'Beans "refried" é', recipe_id: null },
]

/** v11 data: a meal with dishes and members, a root series, a member split off it and an emptied member. */
async function seedV11(d: Driver, prefix = ''): Promise<void> {
  const id = (s: string) => `${prefix}${s}`
  await d.run(`UPDATE meals SET extra_dishes = ?, first_dish_id = ?, member_ids = ? WHERE id = ?`, [
    JSON.stringify(DISHES),
    'd1',
    JSON.stringify([id('m2')]),
    id('ml1'),
  ])
  await d.run(
    `INSERT INTO meal_series (id, household_id, meal_type, title, recipe_id, first_dish_id, extra_dishes, member_ids, recurrence, start_date, end_date, skip_dates, split_from, created_at, updated_at)
     VALUES (?, ?, 'dinner', 'Taco night', ?, NULL, ?, ?, 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,FR;WKST=SU', '2026-12-01', NULL, '["2026-12-04","2026-12-15"]', NULL, '2026-11-03T00:00:00.000Z', '2026-11-04T00:00:00.000Z'),
            (?, ?, 'dinner', 'Taco night (new)', NULL, 'd1', '[]', '[]', 'RRULE:FREQ=WEEKLY;BYDAY=TU', '2026-12-15', '2027-03-30', '[]', ?, '2026-11-05T00:00:00.000Z', '2026-11-05T00:00:00.000Z'),
            (?, ?, 'breakfast', 'Oatmeal', NULL, NULL, '[]', '[]', 'RRULE:FREQ=DAILY', '2027-01-05', '2027-01-05', '["2027-01-05"]', ?, '2026-11-06T00:00:00.000Z', '2026-11-06T00:00:00.000Z')`,
    [
      id('ms-root'), id('h1'), id('r1'), JSON.stringify(DISHES), JSON.stringify([id('m1'), id('m2')]),
      id('ms-split'), id('h1'), id('ms-root'),
      id('ms-empty'), id('h1'), id('ms-root'),
    ]
  )
}

/** Every row of every backed-up table, ordered by id. */
async function snapshot(d: Driver): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {}
  for (const table of BACKUP_TABLES) out[table] = await d.all(`SELECT * FROM "${table}" ORDER BY id`)
  return out
}

/** A backup written by an older database at a shipped schema: every table it had, labelled with its version. */
async function shippedBackup(version: 1 | 10): Promise<{ backup: Record<string, unknown>; meals: Record<string, unknown>[] }> {
  const old = openNodeDriver()
  try {
    await (version === 1 ? buildShippedV1 : buildShippedV10)(old)
    await seedHousehold(old)
    const tables: Record<string, unknown[]> = {}
    for (const t of BACKUP_TABLES) {
      if (t === 'meal_series') continue
      const exists = await old.get(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`, [t])
      if (exists) tables[t] = await old.all(`SELECT * FROM "${t}" ORDER BY rowid`)
    }
    tables.kv = await old.all(`SELECT key, value FROM kv WHERE key = 'current_member_id'`)
    const meals = tables.meals as Record<string, unknown>[]
    for (const m of meals) for (const col of ['extra_dishes', 'first_dish_id', 'member_ids']) expect(m).not.toHaveProperty(col)
    return { backup: { format: BACKUP_FORMAT, schemaVersion: version, appVersion: '1.0.0', exportedAt: '2026-12-01T00:00:00.000Z', tables }, meals }
  } finally {
    old.close()
  }
}

// ---------------------------------------------------------------------------
// the format
// ---------------------------------------------------------------------------

describe('backup format 11', () => {
  it('BACKUP_UPGRADES[11] is v11MealRow on every meals row: missing columns at the defaults, present values kept, other tables alone', () => {
    const meals = [
      { id: 'a', title: 'Chili' },
      { id: 'b', title: 'Soup', member_ids: '["m1"]' },
      'not a row',
    ]
    const lists = [{ id: 'l1' }]
    const out = BACKUP_UPGRADES[11]({ meals, lists })
    expect(out.meals).toEqual([
      { id: 'a', title: 'Chili', extra_dishes: '[]', first_dish_id: null, member_ids: '[]' },
      { id: 'b', title: 'Soup', extra_dishes: '[]', first_dish_id: null, member_ids: '["m1"]' },
      'not a row',
    ])
    expect((out.meals as unknown[])[0]).toEqual(v11MealRow(meals[0] as Record<string, unknown>))
    expect(out.lists).toBe(lists)
    const none = { lists }
    expect(BACKUP_UPGRADES[11](none)).toBe(none)
  })

  it('exports at the current format (11 and later) with the new meal columns and meal_series', async () => {
    await seedHousehold(db)
    await seedV11(db)
    const backup = await exportJson(db)
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(11)
    expect(backup).toMatchObject({ format: BACKUP_FORMAT, schemaVersion: SCHEMA_VERSION })
    expect(BACKUP_TABLES).toContain('meal_series')
    expect(backup.tables.meals!.find((m) => m.id === 'ml1')).toMatchObject({ extra_dishes: JSON.stringify(DISHES), first_dish_id: 'd1', member_ids: '["m2"]' })
    expect(backup.tables.meals!.find((m) => m.id === 'ml2')).toMatchObject({ extra_dishes: '[]', first_dish_id: null, member_ids: '[]' })
    expect(backup.tables.meal_series!.map((s) => [s.id, s.split_from])).toEqual([
      ['ms-root', null],
      ['ms-split', 'ms-root'],
      ['ms-empty', 'ms-root'],
    ])
  })

  it('round-trips the new columns, meal_series and the category settings exactly, into a database with other data, and passes the pre-share check', async () => {
    await seedHousehold(db)
    await seedV11(db)
    const before = await snapshot(db)
    const exported = await exportBackup(db)
    const text = JSON.stringify(exported.backup)
    await expect(assertRestorable(db, exported, text)).resolves.toBeUndefined()

    const other = await freshDb()
    await seedHousehold(other, 'x-')
    await seedV11(other, 'x-')
    const { counts, strippedFields } = await importBackup(other, text)
    expect(strippedFields).toBe(0)
    expect(counts).toMatchObject({ meals: 2, meal_series: 3 })
    expect(await snapshot(other)).toEqual(before)
    expect((await other.get<{ settings: string }>('SELECT settings FROM households'))!.settings).toBe(SETTINGS)
    expect(await other.all('PRAGMA foreign_key_check')).toEqual([])
  })

  it('a format 10 backup (the owners\' iPads) restores with the defaults and no repeating meals, replacing the series on this device', async () => {
    const { backup, meals } = await shippedBackup(10)
    await seedHousehold(db, 'x-')
    await seedV11(db, 'x-')
    const { counts } = await importBackup(db, JSON.stringify(backup))
    expect(counts).toMatchObject({ meals: 2, meal_series: 0 })
    expect(await db.all('SELECT * FROM meals ORDER BY rowid')).toEqual(meals.map((m) => v11MealRow(m)))
    expect(await db.all('SELECT * FROM meal_series')).toEqual([])
    expect(await db.all('PRAGMA foreign_key_check')).toEqual([])
  })

  it('a format 1 backup restores with the defaults and no repeating meals', async () => {
    const { backup, meals } = await shippedBackup(1)
    await seedHousehold(db, 'x-')
    await seedV11(db, 'x-')
    const { counts } = await importBackup(db, JSON.stringify(backup))
    expect(counts).toMatchObject({ meals: 2, meal_series: 0 })
    const restored = await db.all<Record<string, unknown>>('SELECT * FROM meals ORDER BY rowid')
    expect(restored).toHaveLength(meals.length)
    for (const [i, m] of meals.entries()) expect(restored[i]).toEqual({ ...m, extra_dishes: '[]', first_dish_id: null, member_ids: '[]' })
    expect(await db.all('SELECT * FROM meal_series')).toEqual([])
  })

  it('a format 10 backup whose meals carry some of the new columns (a hand edit) restores them, the others at the defaults', async () => {
    const { backup } = await shippedBackup(10)
    const tables = backup.tables as Record<string, Record<string, unknown>[]>
    tables.meals[0] = { ...tables.meals[0], member_ids: '["m2"]' }
    await importBackup(db, JSON.stringify(backup))
    expect(await db.all('SELECT id, extra_dishes, first_dish_id, member_ids FROM meals ORDER BY rowid')).toEqual([
      { id: 'ml1', extra_dishes: '[]', first_dish_id: null, member_ids: '["m2"]' },
      { id: 'ml2', extra_dishes: '[]', first_dish_id: null, member_ids: '[]' },
    ])
  })
})

// ---------------------------------------------------------------------------
// the row validator (restore and sync)
// ---------------------------------------------------------------------------

const MEAL = {
  id: 'ml1',
  household_id: 'h1',
  date: '2026-12-01',
  meal_type: 'dinner',
  title: 'Chili',
  recipe_id: null,
  created_at: '2026-11-01T00:00:00.000Z',
  updated_at: '2026-11-01T00:00:00.000Z',
  extra_dishes: '[]',
  first_dish_id: null,
  member_ids: '[]',
}

// 2026-12-01 is a Tuesday.
const SERIES = {
  id: 'ms1',
  household_id: 'h1',
  meal_type: 'dinner',
  title: 'Taco night',
  recipe_id: null,
  first_dish_id: null,
  extra_dishes: '[]',
  member_ids: '[]',
  recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU',
  start_date: '2026-12-01',
  end_date: null,
  skip_dates: '[]',
  split_from: null,
  created_at: '2026-11-01T00:00:00.000Z',
  updated_at: '2026-11-01T00:00:00.000Z',
}

const dish = (over: Record<string, unknown> = {}) => ({ id: 'd2', title: 'Rice', recipe_id: null, ...over })
const dishes = (...xs: unknown[]) => JSON.stringify(xs)
const many = (n: number, f: (i: number) => unknown) => Array.from({ length: n }, (_, i) => f(i))
const longId = 'x'.repeat(MAX_MEAL_ID_CHARS + 1)

/** A backup holding the household and one row of `table` (meals or meal_series). */
function backupWith(table: 'meals' | 'meal_series', row: Record<string, unknown>) {
  return {
    format: BACKUP_FORMAT,
    schemaVersion: SCHEMA_VERSION,
    appVersion: 'test',
    exportedAt: '2026-12-21T00:00:00.000Z',
    tables: {
      households: [{ id: 'h1', name: 'Home' }],
      members: [{ id: 'm1', household_id: 'h1', name: 'Ann', role: 'admin', color: '#f00' }],
      [table]: [row],
    },
  }
}

/** Content checks shared by meals and meal_series: [label, columns, reason]. */
const CONTENT_CASES: [string, Record<string, unknown>, RegExp][] = [
  ['unreadable dishes', { extra_dishes: '[{"id":' }, /unreadable dishes/],
  ['dishes that are an object', { extra_dishes: '{"id":"d2"}' }, /unreadable dishes/],
  [`more than ${MAX_EXTRA_DISHES} extra dishes`, { extra_dishes: dishes(...many(MAX_EXTRA_DISHES + 1, (i) => dish({ id: `d${i + 2}` }))) }, /more than 8 dishes/],
  ['a dish that is not an object', { extra_dishes: dishes('Rice') }, /invalid dish/],
  ['a dish without recipe_id', { extra_dishes: dishes({ id: 'd2', title: 'Rice' }) }, /invalid dish/],
  ['a dish with another field', { extra_dishes: dishes(dish({ qty: 2 })) }, /invalid dish/],
  ['a dish with an empty id', { extra_dishes: dishes(dish({ id: '' })) }, /dish with an invalid id/],
  ['a dish with a number id', { extra_dishes: dishes(dish({ id: 2 })) }, /dish with an invalid id/],
  [`a dish id over ${MAX_MEAL_ID_CHARS} characters`, { extra_dishes: dishes(dish({ id: longId })) }, /dish with an invalid id/],
  ['two dishes with the same id', { extra_dishes: dishes(dish(), dish({ title: 'Beans' })) }, /two dishes with the same id/],
  ['an extra dish with the row id (first_dish_id NULL)', { extra_dishes: dishes(dish({ id: 'ROW' })) }, /two dishes with the same id/],
  ['an extra dish with the first dish id', { first_dish_id: 'd1', extra_dishes: dishes(dish({ id: 'd1' })) }, /two dishes with the same id/],
  ['a dish with an empty name', { extra_dishes: dishes(dish({ title: '' })) }, /dish with an invalid name/],
  ['a dish with a blank name', { extra_dishes: dishes(dish({ title: '   ' })) }, /dish with an invalid name/],
  ['a dish name that is not trimmed', { extra_dishes: dishes(dish({ title: ' Rice' })) }, /dish with an invalid name/],
  [`a dish name over ${MAX_DISH_TITLE_CHARS} characters`, { extra_dishes: dishes(dish({ title: 'r'.repeat(MAX_DISH_TITLE_CHARS + 1) })) }, /dish with an invalid name/],
  ['a dish name with a line break', { extra_dishes: dishes(dish({ title: 'Rice\nand beans' })) }, /dish with an invalid name/],
  ['a dish name with a NUL inside the JSON', { extra_dishes: '[{"id":"d2","title":"Ri\\u0000ce","recipe_id":null}]' }, /dish with an invalid name/],
  ['a dish name that is not text', { extra_dishes: dishes(dish({ title: 7 })) }, /dish with an invalid name/],
  ['a dish recipe link that is empty', { extra_dishes: dishes(dish({ recipe_id: '' })) }, /invalid recipe link/],
  [`a dish recipe link over ${MAX_MEAL_ID_CHARS} characters`, { extra_dishes: dishes(dish({ recipe_id: longId })) }, /invalid recipe link/],
  ['a dish recipe link that is a number', { extra_dishes: dishes(dish({ recipe_id: 3 })) }, /invalid recipe link/],
  ['an empty first dish id', { first_dish_id: '' }, /invalid first dish id/],
  [`a first dish id over ${MAX_MEAL_ID_CHARS} characters`, { first_dish_id: longId }, /invalid first dish id/],
  ['members that are not an array', { member_ids: '{"m1":true}' }, /invalid members/],
  ['unreadable members', { member_ids: '["m1"' }, /invalid members/],
  [`more than ${MAX_MEAL_MEMBERS} members`, { member_ids: JSON.stringify(many(MAX_MEAL_MEMBERS + 1, (i) => `m${i}`)) }, /invalid members/],
  ['an empty member id', { member_ids: '[""]' }, /invalid members/],
  ['a member id that is a number', { member_ids: '[1]' }, /invalid members/],
  [`a member id over ${MAX_MEAL_ID_CHARS} characters`, { member_ids: JSON.stringify([longId]) }, /invalid members/],
  ['a raw NUL in the dishes column', { extra_dishes: '[]\u0000' }, /extra_dishes contains a NUL character/],
  ['a raw NUL in the members column', { member_ids: '["m1\u0000"]' }, /member_ids contains a NUL character/],
]

const SERIES_CASES: [string, Record<string, unknown>, RegExp][] = [
  ['a monthly repeat', { recurrence: 'RRULE:FREQ=MONTHLY' }, /repeats in a way this app does not support/],
  ['a yearly repeat', { recurrence: 'RRULE:FREQ=YEARLY' }, /repeats in a way this app does not support/],
  ['a rule without FREQ', { recurrence: 'RRULE:BYDAY=TU' }, /repeats in a way this app does not support/],
  ['a daily repeat every 2 days', { recurrence: 'RRULE:FREQ=DAILY;INTERVAL=2' }, /repeats in a way this app does not support/],
  ['a daily repeat with weekdays', { recurrence: 'RRULE:FREQ=DAILY;BYDAY=TU' }, /repeats in a way this app does not support/],
  ['a COUNT', { recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU;COUNT=4' }, /repeats in a way this app does not support/],
  ['an UNTIL', { recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU;UNTIL=20270101T235959Z' }, /repeats in a way this app does not support/],
  ['a weekly repeat every 5 weeks', { recurrence: 'RRULE:FREQ=WEEKLY;INTERVAL=5;BYDAY=TU;WKST=SU' }, /interval other than 1 to 4 weeks/],
  ['an interval of 0', { recurrence: 'RRULE:FREQ=WEEKLY;INTERVAL=0;BYDAY=TU' }, /interval other than 1 to 4 weeks/],
  ['an interval with a leading zero', { recurrence: 'RRULE:FREQ=WEEKLY;INTERVAL=02;BYDAY=TU;WKST=SU' }, /interval other than 1 to 4 weeks/],
  ['every 2 weeks without WKST', { recurrence: 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU' }, /without a week start/],
  ['a week that starts on Monday', { recurrence: 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU;WKST=MO' }, /week that does not start on Sunday/],
  ['a weekly repeat without weekdays', { recurrence: 'RRULE:FREQ=WEEKLY' }, /weekly without weekdays/],
  ['an ordinal weekday', { recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=1TU' }, /invalid weekdays/],
  ['a weekday given twice', { recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU,TU' }, /invalid weekdays/],
  ['lower-case weekdays', { recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=tu' }, /invalid weekdays/],
  ['weekdays without the first day\'s', { recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE' }, /does not repeat on the weekday of its first day/],
  ['a part given twice', { recurrence: 'RRULE:FREQ=WEEKLY;FREQ=WEEKLY;BYDAY=TU' }, /part given twice/],
  ['an empty part', { recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU;' }, /unreadable repeat rule/],
  ['a raw NUL in the rule', { recurrence: 'RRULE:FREQ=DAILY\u0000' }, /recurrence contains a NUL character/],
  ['an impossible first day', { start_date: '2026-02-30', recurrence: 'RRULE:FREQ=DAILY' }, /invalid first day/],
  ['a first day before the year 1000', { start_date: '0999-12-31', recurrence: 'RRULE:FREQ=DAILY' }, /invalid first day/],
  ['a first day in a two-digit year', { start_date: '0050-03-01', recurrence: 'RRULE:FREQ=DAILY' }, /invalid first day/],
  ['an impossible last day', { end_date: '2026-13-01' }, /invalid last day/],
  ['an end before the start', { end_date: '2026-11-30' }, /ends before it starts/],
  ['skipped days that are not an array', { skip_dates: '"2026-12-08"' }, /invalid skipped days/],
  ['an impossible skipped day', { skip_dates: '["2026-12-32"]' }, /invalid skipped days/],
  ['a skipped day before the year 1000', { skip_dates: '["0999-12-31","2026-12-08"]' }, /invalid skipped days/],
  ['skipped days out of order', { skip_dates: '["2026-12-15","2026-12-08"]' }, /invalid skipped days/],
  ['a skipped day twice', { skip_dates: '["2026-12-08","2026-12-08"]' }, /invalid skipped days/],
  [
    `more than ${MAX_SKIP_DATES} skipped days`,
    { skip_dates: JSON.stringify(many(MAX_SKIP_DATES + 1, (i) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10))) },
    /invalid skipped days/,
  ],
  ['an empty lineage root', { split_from: '' }, /invalid lineage/],
  [`a lineage root over ${MAX_MEAL_ID_CHARS} characters`, { split_from: longId }, /invalid lineage/],
  ['a series split from itself', { split_from: 'ms1' }, /split from itself/],
]

describe('the v11 row validator refuses each malformed value', () => {
  const rowId = (table: 'meals' | 'meal_series') => (table === 'meals' ? MEAL.id : SERIES.id)
  const cases = [
    ...CONTENT_CASES.map(([label, cols, reason]) => ['meals', label, cols, reason.source] as const),
    ...CONTENT_CASES.map(([label, cols, reason]) => ['meal_series', label, cols, reason.source] as const),
    ...SERIES_CASES.map(([label, cols, reason]) => ['meal_series', label, cols, reason.source] as const),
  ]

  it.each(cases)('%s: %s (restore and sync)', async (table, _label, cols, reason) => {
    const base = table === 'meals' ? MEAL : SERIES
    const row: Record<string, unknown> = { ...base }
    // 'ROW' stands for the row's own id.
    for (const [k, v] of Object.entries(cols)) row[k] = typeof v === 'string' ? v.replaceAll('"ROW"', JSON.stringify(rowId(table))) : v
    const what = table === 'meals' ? 'a meal' : 'a repeating meal'
    const re = /NUL character/.test(reason) ? new RegExp(reason) : new RegExp(`${what} .*${reason}`)
    // Restore: the whole backup is refused, with a message that names the problem.
    const err = await validateBackup(db, backupWith(table, row)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(BackupError)
    expect((err as Error).message).toMatch(re)
    // Sync: the same check on a row from another device.
    const columns = await columnsOf(db, table)
    expect(() => validateRow(table, columns, row, { sync: { rowId: rowId(table) } })).toThrow(re)
  })
})

describe('the v11 row validator accepts what the app writes', () => {
  it.each([
    ['a daily repeat', 'RRULE:FREQ=DAILY'],
    ['a weekly repeat on the first day', 'RRULE:FREQ=WEEKLY;BYDAY=TU'],
    ['a weekly repeat on several days', 'RRULE:FREQ=WEEKLY;BYDAY=SU,TU,SA'],
    ['INTERVAL=1 written out', 'RRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=TU'],
    ['WKST=SU at interval 1', 'RRULE:FREQ=WEEKLY;BYDAY=TU;WKST=SU'],
    ['every 4 weeks', 'RRULE:FREQ=WEEKLY;INTERVAL=4;BYDAY=TU,TH;WKST=SU'],
    ['the parts in another order', 'RRULE:WKST=SU;BYDAY=FR,TU;INTERVAL=3;FREQ=WEEKLY'],
  ])('%s', (_label, rule) => {
    expect(mealRepeatProblem(rule, '2026-12-01')).toBeNull()
  })

  it('the weekday check reads the first day in its own year (1000-01-01 was a Wednesday)', () => {
    expect(mealRepeatProblem('RRULE:FREQ=WEEKLY;BYDAY=WE', '1000-01-01')).toBeNull()
    expect(mealRepeatProblem('RRULE:FREQ=WEEKLY;BYDAY=MO', '1000-01-01')).toMatch(/weekday of its first day/)
  })

  it('the limits themselves, non-ASCII names, a blank series title and a series alone in its lineage restore', async () => {
    const meal = {
      ...MEAL,
      title: 'x'.repeat(10_000), // meals.title has no length check: no older backup is refused
      first_dish_id: 'i'.repeat(MAX_MEAL_ID_CHARS),
      extra_dishes: dishes(
        ...many(MAX_EXTRA_DISHES, (i) => dish({ id: `d${i + 2}`, title: i === 0 ? 'r'.repeat(MAX_DISH_TITLE_CHARS) : `Phở ${i} 🍜`, recipe_id: i % 2 ? 'r9' : null }))
      ),
      member_ids: JSON.stringify(many(MAX_MEAL_MEMBERS, (i) => `m${i}`)),
    }
    const series = {
      ...SERIES,
      title: '',
      skip_dates: JSON.stringify(many(MAX_SKIP_DATES, (i) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10))),
      end_date: '2026-12-01',
      split_from: 'a-root-that-is-gone',
    }
    const backup = backupWith('meals', meal)
    ;(backup.tables as Record<string, unknown[]>).meal_series = [series]
    const { strippedFields } = await importBackup(db, JSON.stringify(backup))
    expect(strippedFields).toBe(0)
    expect(await db.get(`SELECT extra_dishes, first_dish_id, member_ids FROM meals`)).toEqual({
      extra_dishes: meal.extra_dishes,
      first_dish_id: meal.first_dish_id,
      member_ids: meal.member_ids,
    })
    expect(await db.get(`SELECT title, skip_dates, split_from FROM meal_series`)).toEqual({ title: '', skip_dates: series.skip_dates, split_from: 'a-root-that-is-gone' })
  })

  it('a NUL in meal_series.title is stripped (free text) instead of refusing the backup; the sync check strips it the same way', async () => {
    const backup = backupWith('meal_series', { ...SERIES, title: 'Taco\u0000 night' })
    const { strippedFields } = await importBackup(db, JSON.stringify(backup))
    expect(strippedFields).toBe(1)
    expect(await db.get(`SELECT title FROM meal_series`)).toEqual({ title: 'Taco night' })
    let stripped = 0
    const row = validateRow('meal_series', await columnsOf(db, 'meal_series'), { ...SERIES, title: 'Taco\u0000 night' }, {
      sync: { rowId: 'ms1' },
      onStrip: () => void stripped++,
    })
    expect(row.title).toBe('Taco night')
    expect(stripped).toBe(1)
  })
})
