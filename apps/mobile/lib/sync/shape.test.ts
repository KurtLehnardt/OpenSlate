/**
 * The sync shape golden test (docs/specs/household-sync.md 8.7): the synced
 * tables of each sync shape are pinned (every column, the CREATE TABLE text, so
 * a CHECK change counts too, and every UNIQUE index, so a new natural key (8.5)
 * counts too). A migration that changes a synced table without bumping
 * SYNC_SHAPE_VERSION (and adding its row upgrade and a new shape-N.json) fails
 * here; a device-only migration, or a plain (non-unique) index added for
 * speed, does not. Older shapes stay pinned too: every table of each older
 * shape, run through the row upgrades, must have exactly its current columns.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MIGRATIONS, SYNCED_TABLES, runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'
import { sha256 } from '../db/testing/v1-fixture'
import { DEFAULT_CODEC, SYNC_ROW_UPGRADES, SYNC_SHAPE_VERSION, SYNC_TABLES, upgradeRow } from './codec'

interface ShapeFixture {
  shape: number
  tables: Record<string, { columns: [string, ...unknown[]][]; sha256: string; unique: unknown[] }>
}

/** The tables each shape added to the synced set (shape 1 is the first set). */
const NEW_TABLES_IN_SHAPE: Readonly<Record<number, readonly string[]>> = {
  2: ['meal_series'],
  3: ['albums', 'media'],
}

const loadShape = (n: number): ShapeFixture | null => {
  try {
    return JSON.parse(readFileSync(new URL(`./testing/shape-${n}.json`, import.meta.url), 'utf8')) as ShapeFixture
  } catch {
    return null
  }
}

async function currentShape(migrations = MIGRATIONS) {
  const d = openNodeDriver()
  await runMigrations(d, migrations)
  const tables: ShapeFixture['tables'] = {}
  for (const t of SYNC_TABLES) {
    const sql = (await d.get<{ sql: string }>(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`, [t]))!.sql
    const columns = (await d.all<{ name: string; type: string; notnull: number; dflt_value: string | null; pk: number }>(`PRAGMA table_info("${t}")`)).map(
      (c): [string, ...unknown[]] => [c.name, c.type, c.notnull, c.dflt_value, c.pk]
    )
    // Every UNIQUE index but the primary key's: name, columns, whether partial, and its SQL (null for a
    // constraint written in CREATE TABLE, which the table's own text already pins).
    const unique: unknown[] = []
    for (const i of await d.all<{ name: string; unique: number; origin: string; partial: number }>(`PRAGMA index_list("${t}")`)) {
      if (i.unique !== 1 || i.origin === 'pk') continue
      const cols = (await d.all<{ seqno: number; name: string }>(`PRAGMA index_info("${i.name}")`)).sort((a, b) => a.seqno - b.seqno).map((c) => c.name)
      const isql = (await d.get<{ sql: string | null }>(`SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?`, [i.name]))?.sql ?? null
      unique.push([i.name, cols, i.partial, isql === null ? null : sha256(isql)])
    }
    unique.sort((a, b) => String((a as unknown[])[0]).localeCompare(String((b as unknown[])[0])))
    tables[t] = { columns, sha256: sha256(sql), unique }
  }
  d.close()
  return tables
}

describe('sync shape', () => {
  it(`the synced tables match the pinned shape ${SYNC_SHAPE_VERSION} (bump SYNC_SHAPE_VERSION when a migration changes a synced table)`, async () => {
    const fixture = loadShape(SYNC_SHAPE_VERSION)
    expect(fixture, `lib/sync/testing/shape-${SYNC_SHAPE_VERSION}.json`).not.toBeNull()
    expect(fixture!.shape).toBe(SYNC_SHAPE_VERSION)
    expect(await currentShape()).toEqual(fixture!.tables)
  })

  it(`shape ${SYNC_SHAPE_VERSION} is every logged table, albums and media included (phase 5), in foreign-key order`, () => {
    expect(SYNC_SHAPE_VERSION).toBe(5)
    expect(SYNC_TABLES).toEqual(SYNCED_TABLES)
    expect(Object.keys(loadShape(SYNC_SHAPE_VERSION)!.tables)).toEqual([...SYNC_TABLES])
    expect(SYNC_TABLES).toContain('meal_series')
    expect(SYNC_TABLES.indexOf('albums')).toBeLessThan(SYNC_TABLES.indexOf('media'))
    // Shapes 1 and 2 left them out.
    expect(Object.keys(loadShape(2)!.tables)).not.toContain('albums')
    expect(Object.keys(loadShape(2)!.tables)).not.toContain('media')
  })

  it('SYNC_ROW_UPGRADES[3] is the identity on every table (shape 3 changed no column)', () => {
    const row = { id: 'x', title: 'Summer' }
    for (const table of SYNC_TABLES) expect(SYNC_ROW_UPGRADES[3](table, row), table).toBe(row)
  })

  it('SYNC_ROW_UPGRADES[4] is the v13 row function: tasks, events and lists gain one column, every other table is left alone', () => {
    const row = { id: 'x', title: 'Summer' }
    const added: Record<string, unknown> = { tasks: { icon: null }, events: { countdown: 0 }, lists: { color: null } }
    for (const table of SYNC_TABLES) {
      if (table in added) expect(SYNC_ROW_UPGRADES[4](table, row), table).toEqual({ ...row, ...(added[table] as object) })
      else expect(SYNC_ROW_UPGRADES[4](table, row), table).toBe(row)
    }
    // A value the row already has is kept.
    expect(SYNC_ROW_UPGRADES[4]('tasks', { ...row, icon: '🦷' })).toEqual({ ...row, icon: '🦷' })
  })

  it('SYNC_ROW_UPGRADES[5] is the v14 row function: a list_items row is an item without a section, every other table is left alone', () => {
    const row = { id: 'x', text: 'Milk' }
    expect(SYNC_ROW_UPGRADES[5]('list_items', row)).toEqual({ ...row, is_section: 0, section_id: null })
    for (const table of SYNC_TABLES.filter((t) => t !== 'list_items')) expect(SYNC_ROW_UPGRADES[5](table, row), table).toBe(row)
    // Values the row already has are kept.
    const has = { ...row, is_section: 1, section_id: 's' }
    expect(SYNC_ROW_UPGRADES[5]('list_items', has)).toBe(has)
  })

  it('every table of every older shape, run through the row upgrades, has exactly its current columns; every added table is listed as new', async () => {
    const current = loadShape(SYNC_SHAPE_VERSION)!.tables
    for (let shape = 1; shape < SYNC_SHAPE_VERSION; shape++) {
      const old = loadShape(shape)
      expect(old, `lib/sync/testing/shape-${shape}.json`).not.toBeNull()
      expect(old!.shape).toBe(shape)
      for (const [table, { columns }] of Object.entries(old!.tables)) {
        expect(current, `${table} left the synced set after shape ${shape}`).toHaveProperty(table)
        // A row of the old shape: every old column, each with its own non-null value of the column's type, so an
        // upgrade that clears, swaps or rewrites any of them fails below.
        const row = Object.fromEntries(
          columns.map(([name, type], i) => [name, type === 'INTEGER' ? 7 + i : `${table}.${name}`] as const)
        )
        const upgraded = upgradeRow(table, row, shape, DEFAULT_CODEC)
        expect(Object.keys(upgraded).sort(), `${table} from shape ${shape}`).toEqual(current[table].columns.map(([name]) => name).sort())
        // An old value is never dropped or rewritten by the upgrade.
        for (const [name] of columns) expect(upgraded[name], `${table}.${name}`).toBe(row[name])
      }
      const added: string[] = []
      for (let v = shape + 1; v <= SYNC_SHAPE_VERSION; v++) added.push(...(NEW_TABLES_IN_SHAPE[v] ?? []))
      expect(Object.keys(current).filter((t) => !(t in old!.tables)).sort(), `tables added after shape ${shape}`).toEqual([...added].sort())
    }
  })

  it('SYNC_ROW_UPGRADES[2] is the v11 row function on meals, and the identity on every other table', () => {
    const meal = { id: 'ml1', household_id: 'h1', date: '2026-12-08', meal_type: 'dinner', title: 'Tacos', recipe_id: 'r1', created_at: 'c', updated_at: 'u' }
    expect(SYNC_ROW_UPGRADES[2]('meals', meal)).toEqual({ ...meal, extra_dishes: '[]', first_dish_id: null, member_ids: '[]' })
    // A value the row already has is kept: the upgrade of a shape 2 row changes nothing.
    const v11 = { ...meal, extra_dishes: '[{"id":"d2","title":"Rice","recipe_id":null}]', first_dish_id: 'd1', member_ids: '["m1"]' }
    expect(SYNC_ROW_UPGRADES[2]('meals', v11)).toEqual(v11)
    const list = { id: 'l1', name: 'Groceries' }
    for (const table of SYNC_TABLES.filter((t) => t !== 'meals')) expect(SYNC_ROW_UPGRADES[2](table, list), table).toBe(list)
  })

  it('every shape after 1 has its row upgrade', () => {
    for (let v = 2; v <= SYNC_SHAPE_VERSION; v++) expect(SYNC_ROW_UPGRADES[v], `SYNC_ROW_UPGRADES[${v}]`).toBeTypeOf('function')
    expect(Object.keys(SYNC_ROW_UPGRADES).map(Number).every((v) => v >= 2 && v <= SYNC_SHAPE_VERSION)).toBe(true)
  })

  it('the golden test catches a synced-table change, and lets a device-only migration through', async () => {
    const next = MIGRATIONS.length + 1
    const synced = await currentShape([...MIGRATIONS, { v: next, sql: 'ALTER TABLE lists ADD COLUMN icon TEXT' }])
    expect(synced).not.toEqual(loadShape(SYNC_SHAPE_VERSION)!.tables)
    const deviceOnly = await currentShape([...MIGRATIONS, { v: next, sql: 'CREATE TABLE device_scratch (k TEXT PRIMARY KEY)' }])
    expect(deviceOnly).toEqual(loadShape(SYNC_SHAPE_VERSION)!.tables)
  })

  it('a new UNIQUE index on a synced table (a new natural key) is a shape change; a plain index is not', async () => {
    const next = MIGRATIONS.length + 1
    const naturalKey = await currentShape([...MIGRATIONS, { v: next, sql: 'CREATE UNIQUE INDEX lists_name ON lists (household_id, name)' }])
    expect(naturalKey).not.toEqual(loadShape(SYNC_SHAPE_VERSION)!.tables)
    const changedKey = await currentShape([
      ...MIGRATIONS,
      { v: next, sql: 'DROP INDEX events_meal; CREATE UNIQUE INDEX events_meal ON events (meal_id, household_id) WHERE meal_id IS NOT NULL' },
    ])
    expect(changedKey).not.toEqual(loadShape(SYNC_SHAPE_VERSION)!.tables)
    const speed = await currentShape([...MIGRATIONS, { v: next, sql: 'CREATE INDEX lists_name ON lists (household_id, name)' }])
    expect(speed).toEqual(loadShape(SYNC_SHAPE_VERSION)!.tables)
  })
})
