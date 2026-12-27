/**
 * Schema v14 (list sections, #250: list_items.is_section and section_id). The
 * upgrade starts from the SHIPPED v13 schema (testing/v13-schema.json), not
 * from the current code's steps: every row, kv key, sync row and change_log
 * entry must come through unchanged. Also the backup side: format 14 carries
 * the sections, and older backups restore without any. Everything runs real SQL
 * on node:sqlite with the device's pragmas.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Driver } from './driver'
import { MIGRATIONS, SCHEMA_VERSION, runMigrations, v14Row } from './migrations'
import { createRepos } from './repos'
import { decodeRow } from './rows'
import { openNodeDriver } from './testing/node-driver'
import { V13_SCHEMA, V14_SCHEMA, buildShippedV1, buildShippedV9, buildShippedV12, buildShippedV13, schemaObjects, sha256 } from './testing/v1-fixture'

vi.mock('react-native-get-random-values', () => ({}))
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))
const { BACKUP_FORMAT, BACKUP_TABLES, BACKUP_UPGRADES, BackupError, assertRestorable, exportBackup, exportJson, importBackup, validateRow } = await import('./backup')
const { columnsOf } = await import('./row-validator')

const UP_TO_V13 = MIGRATIONS.filter((m) => m.v <= 13)
const UP_TO_V14 = MIGRATIONS.filter((m) => m.v <= 14)
const V14_STEP = MIGRATIONS.find((m) => m.v === 14)!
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
const strip = (objs: { type: string; name: string; tbl_name: string; sha256: string | null }[]) =>
  objs.map(({ type, name, tbl_name, sha256: h }) => ({ type, name, tbl_name, sha256: h }))
const byName = (objs: { type: string; name: string; sha256: string | null }[]) => Object.fromEntries(objs.map((o) => [`${o.type}:${o.name}`, o.sha256]))
const rootPage = async (d: Driver) => (await d.get<{ rootpage: number }>(`SELECT rootpage FROM sqlite_master WHERE name = 'list_items'`))!.rootpage

/** Every row of every table the database has (kv and the device-only tables included), in storage order. */
async function snapshot(d: Driver): Promise<Record<string, Record<string, unknown>[]>> {
  const out: Record<string, Record<string, unknown>[]> = {}
  const tables = await d.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'change_log' ORDER BY name`)
  for (const { name } of tables) out[name] = await d.all(`SELECT * FROM "${name}"`)
  return out
}
const upgraded = (before: Record<string, Record<string, unknown>[]>) =>
  Object.fromEntries(Object.entries(before).map(([t, rows]) => [t, rows.map((r) => v14Row(t, r))]))

/** Lists in plain SQL every version since v1 accepts. */
async function seedCommon(d: Driver, prefix = ''): Promise<void> {
  const p = prefix
  await d.exec(`
    INSERT INTO households (id, name, timezone) VALUES ('${p}h1', 'Home', 'Pacific/Auckland');
    INSERT INTO members (id, household_id, name, role, color) VALUES ('${p}m1', '${p}h1', 'Mom', 'admin', '#f00');
    INSERT INTO lists (id, household_id, name, is_default, sort_order) VALUES ('${p}l1', '${p}h1', 'Groceries', 1, 0), ('${p}l2', '${p}h1', 'Äpfel', 0, 1);
    INSERT INTO list_items (id, list_id, text, checked, sort_order) VALUES
      ('${p}li1', '${p}l1', 'Milk "2%"', 1, 0), ('${p}li2', '${p}l1', 'Käse 🧀', 0, 1), ('${p}li3', '${p}l2', 'Boskoop', 0, 0);
    INSERT INTO kv (key, value) VALUES ('current_member_id', '${p}m1');
  `)
}

/** The owner's iPad: exactly the shipped v13 schema, with sync bookkeeping and a change log. */
async function v13Database(): Promise<TestDb> {
  const d = track(openNodeDriver())
  await buildShippedV13(d)
  expect(await userVersion(d)).toBe(13)
  await seedCommon(d)
  await d.exec(`
    UPDATE lists SET color = '#336699' WHERE id = 'l1';
    INSERT INTO tasks (id, household_id, title, icon) VALUES ('t1', 'h1', 'Teeth', '🦷');
    INSERT INTO kv (key, value) VALUES ('onboarding_complete', '1'), ('sync.enabled', '1');
    INSERT INTO sync_records (table_name, row_id, change_tag, system_fields, stamp) VALUES ('list_items', 'li1', 'tag1', 'sf', '2026-12-01T00:00:00.000Z|dev');
    INSERT INTO sync_quarantine (record_name, table_name, row_id, reason, shape, stamp, change_tag, system_fields, data, first_seen_at)
      VALUES ('list_items:q1', 'list_items', 'q1', 'invalid', 4, 's', 't', 'sf', '{}', '2026-12-01T00:00:00.000Z');
  `)
  await d.run('UPDATE list_items SET updated_at = ?', [OLD])
  await d.run('DELETE FROM change_log WHERE seq % 3 = 0')
  return d
}

describe('v14 golden schema', () => {
  it('the fixture is self-consistent (each sha256 matches its SQL)', () => {
    expect(V14_SCHEMA.userVersion).toBe(14)
    for (const o of V14_SCHEMA.objects) expect(o.sha256, o.name).toBe(o.sql === null ? null : sha256(o.sql))
  })

  it("the current code's steps up to v13 still produce exactly the v13 sqlite_master, and a fresh install exactly v14's", async () => {
    const d = track(openNodeDriver())
    expect(await runMigrations(d, UP_TO_V13)).toBe(13)
    expect(strip(await schemaObjects(d))).toEqual(strip(V13_SCHEMA.objects))
    const fresh = track(openNodeDriver())
    expect(await runMigrations(fresh, UP_TO_V14)).toBe(14)
    expect(strip(await schemaObjects(fresh))).toEqual(strip(V14_SCHEMA.objects))
  })

  it('v14 only adds two columns to list_items: no new object, and only that table and its update trigger change', () => {
    expect(V14_STEP.name).toBe('list_sections')
    expect(V14_STEP.fkOff).toBeUndefined()
    const statements = V14_STEP.sql!.split(';').map((s) => s.trim()).filter(Boolean)
    expect(statements).toHaveLength(2)
    for (const s of statements) expect(s).toMatch(/^ALTER TABLE list_items ADD COLUMN /)
    const v13 = byName(V13_SCHEMA.objects)
    const v14 = byName(V14_SCHEMA.objects)
    expect(Object.keys(v14).sort()).toEqual(Object.keys(v13).sort())
    expect(Object.keys(v13).filter((k) => v14[k] !== v13[k]).sort()).toEqual(['table:list_items', 'trigger:list_items_au'])
  })
})

describe("upgrading the owner's populated v13 database to v14", () => {
  it('keeps every row, kv key, change_log entry and sync row; each item is v14Row of itself; no timestamp moves, no table is rebuilt', async () => {
    const db = await v13Database()
    const before = await snapshot(db)
    const logBefore = await changeLog(db)
    const page = await rootPage(db)
    expect(before.list_items).toHaveLength(3)
    expect(logBefore.length).toBeGreaterThan(5)

    expect(await runMigrations(db, UP_TO_V14)).toBe(14)
    const after = await snapshot(db)
    expect(after).toEqual(upgraded(before))
    for (const r of after.list_items) expect(r).toMatchObject({ is_section: 0, section_id: null, updated_at: OLD })
    expect(await changeLog(db)).toEqual(logBefore)
    expect(await rootPage(db)).toBe(page)
    expect(byName(await schemaObjects(db))).toEqual(byName(V14_SCHEMA.objects))
    expect(await db.all('PRAGMA foreign_key_check')).toEqual([])
    expect(await db.get('PRAGMA integrity_check')).toEqual({ integrity_check: 'ok' })
    expect(decodeRow('list_items', after.list_items[0]).is_section).toBe(false)
  })

  it('a change of only a new column is logged once and moves updated_at; the same value again does nothing', async () => {
    const db = await v13Database()
    await runMigrations(db)
    for (const [id, column, value] of [['li1', 'section_id', 's1'], ['li2', 'is_section', 1]] as const) {
      await db.run('DELETE FROM change_log')
      await db.run(`UPDATE list_items SET ${column} = ? WHERE id = ?`, [value, id])
      await db.run(`UPDATE list_items SET ${column} = ? WHERE id = ?`, [value, id])
      expect((await changeLog(db)).map((r) => `${r.table_name}:${r.row_id}:${r.op}`), column).toEqual([`list_items:${id}:U`])
      expect((await db.get<{ updated_at: string }>('SELECT updated_at FROM list_items WHERE id = ?', [id]))!.updated_at).not.toBe(OLD)
    }
  })

  it('a step that fails leaves the database at v13 with every row', async () => {
    const db = await v13Database()
    const before = await snapshot(db)
    const broken = [...UP_TO_V13, { ...V14_STEP, sql: `${V14_STEP.sql}\nALTER TABLE list_items ADD COLUMN section_id TEXT;` }]
    await expect(runMigrations(db, broken)).rejects.toThrow(/Migration v14 \(list_sections\) failed/)
    expect(await userVersion(db)).toBe(13)
    expect(await snapshot(db)).toEqual(before)
  })

  it.each([
    ['v1', buildShippedV1],
    ['v9', buildShippedV9],
    ['v12', buildShippedV12],
  ] as const)('a %s database goes to v14 in one start: every item in its place, without a section', async (_name, build) => {
    const d = track(openNodeDriver())
    await build(d)
    await seedCommon(d)
    const before = await d.all<Record<string, unknown>>('SELECT * FROM list_items ORDER BY id')
    expect(await runMigrations(d, UP_TO_V14)).toBe(14)
    expect(await d.all('SELECT * FROM list_items ORDER BY id')).toEqual(before.map((r) => ({ ...r, is_section: 0, section_id: null })))
  })
})

describe('the columns', () => {
  it('is_section is 0 or 1; section_id takes any text, so no item is ever refused for its section', async () => {
    const db = await v13Database()
    await runMigrations(db)
    await expect(db.run(`UPDATE list_items SET is_section = 2 WHERE id = 'li1'`)).rejects.toThrow(/CHECK/)
    await expect(db.run(`UPDATE list_items SET is_section = NULL WHERE id = 'li1'`)).rejects.toThrow(/NOT NULL/)
    const row = (await db.get<Record<string, unknown>>(`SELECT * FROM list_items WHERE id = 'li1'`))!
    const columns = await columnsOf(db, 'list_items')
    for (const section_id of ['nowhere', '', 'x'.repeat(500), null]) {
      await db.run(`UPDATE list_items SET section_id = ? WHERE id = 'li1'`, [section_id])
      expect(validateRow('list_items', columns, { ...row, section_id }, { sync: { rowId: 'li1' } }).section_id).toBe(section_id)
    }
    // A shape 5 record carries the whole row: one without the column is refused, not guessed.
    const { section_id: _s, ...without } = row
    expect(() => validateRow('list_items', columns, without, { sync: { rowId: 'li1' } })).toThrow(/no section_id column/)
  })

  it('v14Row adds the defaults, keeps the values a row has, and returns a row of another table as it is', () => {
    expect(v14Row('list_items', { id: 'a' })).toEqual({ id: 'a', is_section: 0, section_id: null })
    expect(v14Row('list_items', { id: 'a', is_section: 1 })).toEqual({ id: 'a', is_section: 1, section_id: null })
    const other = { id: 'a' }
    for (const t of ['lists', 'tasks', 'constructor']) expect(v14Row(t, other)).toBe(other)
  })
})

// ---------------------------------------------------------------------------
// backups
// ---------------------------------------------------------------------------

/** A list with two sections, one of them empty, made by the repositories. */
async function v14Database(prefix = ''): Promise<TestDb> {
  const d = track(openNodeDriver())
  await runMigrations(d)
  await seedCommon(d, prefix)
  const repos = createRepos(d)
  await repos.listSections.create({ id: `${prefix}s1`, list_id: `${prefix}l1`, name: 'Dairy' })
  await repos.listSections.create({ id: `${prefix}s2`, list_id: `${prefix}l1`, name: 'Produce' })
  await repos.listItems.moveToSection(`${prefix}li1`, `${prefix}s1`)
  return d
}

describe('backup format 14', () => {
  it('BACKUP_UPGRADES[14] is v14Row on every item, and leaves other tables and odd input alone', () => {
    const lists = [{ id: 'l1' }]
    const out = BACKUP_UPGRADES[14]({ list_items: [{ id: 'a' }, { id: 'b', is_section: 1, section_id: null }, 'junk'], lists })
    expect(out).toEqual({ list_items: [{ id: 'a', is_section: 0, section_id: null }, { id: 'b', is_section: 1, section_id: null }, 'junk'], lists })
    expect(out.lists).toBe(lists)
    expect(BACKUP_UPGRADES[14]({})).toEqual({})
    expect(BACKUP_UPGRADES[14]({ list_items: 'junk' })).toEqual({ list_items: 'junk' })
  })

  it('round-trips the sections, their order, an empty one and the items in them, and passes the pre-share check', async () => {
    const db = await v14Database()
    // An item whose section was deleted comes back as it is too.
    await db.run(`UPDATE list_items SET section_id = 'gone' WHERE id = 'li2'`)
    const before = await db.all('SELECT * FROM list_items ORDER BY id')
    const exported = await exportBackup(db)
    const text = JSON.stringify(exported.backup)
    expect(exported.backup.schemaVersion).toBe(SCHEMA_VERSION)
    await expect(assertRestorable(db, exported, text)).resolves.toBeUndefined()
    const other = await v14Database('x-')
    await importBackup(other, text)
    expect(await other.all('SELECT * FROM list_items ORDER BY id')).toEqual(before)
    const repos = createRepos(other)
    expect((await repos.listSections.list('l1')).map((s) => s.name)).toEqual(['Dairy', 'Produce'])
    expect((await repos.listItems.list('l1')).map((i) => [i.text, i.section_id])).toEqual([['Käse 🧀', 'gone'], ['Milk "2%"', 's1']])
  })

  it.each([
    [1, buildShippedV1],
    [12, buildShippedV12],
    [13, buildShippedV13],
  ] as const)('a format %i backup restores without sections, replacing those on this device', async (version, build) => {
    const old = track(openNodeDriver())
    await build(old)
    await seedCommon(old)
    const tables: Record<string, Record<string, unknown>[]> = {}
    for (const t of BACKUP_TABLES) {
      if (await old.get(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`, [t])) tables[t] = await old.all(`SELECT * FROM "${t}" ORDER BY rowid`)
    }
    for (const r of tables.list_items) expect(r).not.toHaveProperty('is_section')
    const db = await v14Database('x-')
    await importBackup(db, JSON.stringify({ format: BACKUP_FORMAT, schemaVersion: version, appVersion: '1.0.0', exportedAt: OLD, tables }))
    expect(await db.all('SELECT id, is_section, section_id FROM list_items ORDER BY id')).toEqual(['li1', 'li2', 'li3'].map((id) => ({ id, is_section: 0, section_id: null })))
  })

  it('a damaged value refuses the backup with a plain message and changes nothing', async () => {
    for (const [column, value, message] of [
      ['is_section', 2, /a list item has an invalid section mark/],
      ['is_section', null, /a list item has an invalid section mark/],
      ['section_id', 5, /list_items\.section_id must be text/],
    ] as const) {
      const db = await v14Database()
      const backup = await exportJson(db)
      const before = await snapshot(db)
      ;(backup.tables as Record<string, Record<string, unknown>[]>).list_items[0][column] = value
      const err = await importBackup(db, JSON.stringify(backup)).catch((e: unknown) => e)
      expect(err, column).toBeInstanceOf(BackupError)
      expect((err as Error).message).toMatch(message)
      expect(await snapshot(db)).toEqual(before)
    }
  })
})
