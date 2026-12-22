/**
 * The sync shape golden test (docs/specs/household-sync.md 8.7): the synced
 * tables of each sync shape are pinned (every column, the CREATE TABLE text, so
 * a CHECK change counts too, and every UNIQUE index, so a new natural key (8.5)
 * counts too). A migration that changes a synced table without bumping
 * SYNC_SHAPE_VERSION (and adding its row upgrade and a new shape-N.json) fails
 * here; a device-only migration, or a plain (non-unique) index added for
 * speed, does not.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MIGRATIONS, SYNCED_TABLES, runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'
import { sha256 } from '../db/testing/v1-fixture'
import { SYNC_ROW_UPGRADES, SYNC_SHAPE_VERSION, SYNC_TABLES } from './codec'

interface ShapeFixture {
  shape: number
  tables: Record<string, { columns: unknown[]; sha256: string; unique: unknown[] }>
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
      (c) => [c.name, c.type, c.notnull, c.dflt_value, c.pk]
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

  it('shape 1 is every logged table but albums and media, in foreign-key order', () => {
    expect(SYNC_TABLES).toEqual(SYNCED_TABLES.filter((t) => t !== 'albums' && t !== 'media'))
    expect(Object.keys(loadShape(1)!.tables)).toEqual([...SYNC_TABLES])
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
