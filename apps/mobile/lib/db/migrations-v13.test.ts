/**
 * Schema v13 (task pictures #247: tasks.icon; and, for the features that
 * follow, events.countdown #248 and lists.color #249). Above all, the upgrade
 * of existing databases: the owner's iPad holds v12 data and runs this step on
 * its next install, so each upgrade starts from the SHIPPED schema of that
 * version (testing/vN-schema.json), not from the current code's steps, and
 * every row, kv key and change_log entry must come through unchanged. Also the
 * backup side: format 13 carries the columns, and older backups restore with
 * the migration's defaults. Everything runs real SQL on node:sqlite with the
 * device's pragmas.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Driver } from './driver'
import { MIGRATIONS, SCHEMA_VERSION, runMigrations, v13Row } from './migrations'
import { decodeRow } from './rows'
import { openNodeDriver } from './testing/node-driver'
import {
  V12_SCHEMA,
  V13_SCHEMA,
  buildShippedV1,
  buildShippedV4,
  buildShippedV9,
  buildShippedV11,
  buildShippedV12,
  schemaObjects,
  sha256,
} from './testing/v1-fixture'

vi.mock('react-native-get-random-values', () => ({}))
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))
const { BACKUP_FORMAT, BACKUP_TABLES, BACKUP_UPGRADES, BackupError, assertRestorable, exportBackup, exportJson, importBackup, validateRow } = await import('./backup')
const { columnsOf, MAX_ICON_CODE_POINTS } = await import('./row-validator')

const UP_TO_V12 = MIGRATIONS.filter((m) => m.v <= 12)
const UP_TO_V13 = MIGRATIONS.filter((m) => m.v <= 13)
const V13_STEP = MIGRATIONS.find((m) => m.v === 13)!

const OLD = '2000-01-01T00:00:00.000Z'
/** A family of four with skin tones: 11 code points, about the longest there is. */
const LONG_EMOJI = '👨🏽‍👩🏽‍👧🏽‍👦🏽'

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
const ops = async (d: Driver) =>
  (await d.all<{ table_name: string; row_id: string; op: string }>('SELECT table_name, row_id, op FROM change_log ORDER BY seq')).map(
    (r) => `${r.table_name}:${r.row_id}:${r.op}`
  )
const strip = (objs: { type: string; name: string; tbl_name: string; sha256: string | null }[]) =>
  objs.map(({ type, name, tbl_name, sha256: h }) => ({ type, name, tbl_name, sha256: h }))
const byName = (objs: { type: string; name: string; sha256: string | null }[]) => Object.fromEntries(objs.map((o) => [`${o.type}:${o.name}`, o.sha256]))
const rootPage = async (d: Driver, name: string) => (await d.get<{ rootpage: number }>(`SELECT rootpage FROM sqlite_master WHERE name = ?`, [name]))!.rootpage

/** Every row of every table the database has (kv and the device-only tables included), in a fixed order. */
async function snapshot(d: Driver): Promise<Record<string, Record<string, unknown>[]>> {
  const out: Record<string, Record<string, unknown>[]> = {}
  const tables = await d.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'change_log' ORDER BY name`)
  for (const { name } of tables) {
    const rows = await d.all<Record<string, unknown>>(`SELECT * FROM "${name}"`)
    out[name] = rows.sort((a, b) => (JSON.stringify([a.id, a.key, a.name]) < JSON.stringify([b.id, b.key, b.name]) ? -1 : 1))
  }
  return out
}
const upgraded = (before: Record<string, Record<string, unknown>[]>) =>
  Object.fromEntries(Object.entries(before).map(([t, rows]) => [t, rows.map((r) => v13Row(t, r))]))

/** A household in plain SQL every version since v1 accepts. */
async function seedCommon(d: Driver, prefix = ''): Promise<void> {
  const p = prefix
  await d.exec(`
    INSERT INTO households (id, name, timezone) VALUES ('${p}h1', 'Home "quoted" é', 'Pacific/Auckland');
    INSERT INTO members (id, household_id, name, role, color) VALUES ('${p}m1', '${p}h1', 'Mom', 'admin', '#f00'), ('${p}m2', '${p}h1', 'Bo', 'child', '#0f0');
    INSERT INTO tasks (id, household_id, assigned_member_id, title, description, category, star_value, recurrence, created_at) VALUES
      ('${p}t1', '${p}h1', '${p}m2', 'Brush teeth 🦷', NULL, 'Morning', 3, 'daily', '2026-01-01T00:00:00.000Z'),
      ('${p}t2', '${p}h1', NULL, 'Müll "raus"', 'Line one
line two', NULL, 1, NULL, '2026-01-02T00:00:00.000Z');
    INSERT INTO task_completions (id, task_id, member_id, completed_at, stars_earned) VALUES ('${p}c1', '${p}t1', '${p}m2', '2026-12-01T08:00:00.000Z', 3);
    INSERT INTO lists (id, household_id, name, is_default, sort_order) VALUES ('${p}l1', '${p}h1', 'Groceries', 1, 0), ('${p}l2', '${p}h1', 'Äpfel', 0, 1);
    INSERT INTO list_items (id, list_id, text, checked) VALUES ('${p}li1', '${p}l1', 'Milk', 1);
    INSERT INTO events (id, household_id, member_id, title, start_time, all_day, color_override) VALUES
      ('${p}e1', '${p}h1', '${p}m2', 'Soccer', '2026-12-01T17:00:00', 0, '#112233'), ('${p}e2', '${p}h1', NULL, 'Trip', '2027-07-01T00:00:00', 1, NULL);
    INSERT INTO events (id, household_id, title, start_time, recurrence_rule) VALUES ('${p}e3', '${p}h1', 'Piano', '2026-12-01T15:00:00', 'RRULE:FREQ=WEEKLY;BYDAY=TU');
    INSERT INTO kv (key, value) VALUES ('current_member_id', '${p}m1');
  `)
}

/** The owner's iPad: exactly the shipped v12 schema with routines, an edited day, sync bookkeeping and a change log. */
async function v12Database(): Promise<TestDb> {
  const d = track(openNodeDriver())
  await buildShippedV12(d)
  expect(await userVersion(d)).toBe(12)
  await seedCommon(d)
  await d.exec(`
    UPDATE tasks SET time_block = 'morning', due_date = '2026-12-01' WHERE id = 't1';
    INSERT INTO tasks (id, household_id, title, due_date, repeat_mode, repeat_every_days, schedule_from) VALUES ('t3', 'h1', 'Sheets', '2026-12-05', 'completion', 14, '2026-12-01T00:00:00.000Z');
    INSERT INTO task_members (id, task_id, member_id) VALUES ('tm1', 't1', 'm2');
    INSERT INTO event_members (id, event_id, member_id) VALUES ('em1', 'e1', 'm2');
    INSERT INTO events (id, household_id, title, start_time, recurrence_parent_id, original_start) VALUES ('e4', 'h1', 'Recital', '2026-12-08T16:00:00', 'e3', '2026-12-08T15:00:00');
    UPDATE lists SET list_type = 'todo' WHERE id = 'l2';
    INSERT INTO meals (id, household_id, date, meal_type, title) VALUES ('ml1', 'h1', '2026-12-08', 'dinner', 'Tacos');
    INSERT INTO events (id, household_id, title, start_time, meal_id) VALUES ('e5', 'h1', 'Tacos', '2026-12-08T18:00:00', 'ml1');
    INSERT INTO media (id, household_id, file_name) VALUES ('x1', 'h1', 'x1.jpg');
    INSERT INTO kv (key, value) VALUES ('onboarding_complete', '1'), ('sync.enabled', '1'), ('sync.status', '{"paused":null}');
    INSERT INTO sync_records (table_name, row_id, change_tag, system_fields, stamp) VALUES ('tasks', 't1', 'tag1', 'sf', '2026-12-01T00:00:00.000Z|dev');
    INSERT INTO sync_quarantine (record_name, table_name, row_id, reason, shape, stamp, change_tag, system_fields, data, first_seen_at)
      VALUES ('tasks:q1', 'tasks', 'q1', 'invalid', 3, 's', 't', 'sf', '{}', '2026-12-01T00:00:00.000Z');
    INSERT INTO sync_files (kind, name, state) VALUES ('photo', 'x1.jpg', 'done');
  `)
  for (const t of ['tasks', 'events', 'lists', 'members', 'meals']) await d.run(`UPDATE "${t}" SET updated_at = ?`, [OLD])
  await d.run(`DELETE FROM change_log WHERE seq % 3 = 0`)
  return d
}

async function expectHealthy(d: Driver): Promise<void> {
  expect(await userVersion(d)).toBe(13)
  expect(await d.all('PRAGMA foreign_key_check')).toEqual([])
  expect(await d.get('PRAGMA integrity_check')).toEqual({ integrity_check: 'ok' })
  expect(await d.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 })
}

describe('v13 golden schema', () => {
  it('the fixture is self-consistent (each sha256 matches its SQL)', () => {
    expect(V13_SCHEMA.userVersion).toBe(13)
    for (const o of V13_SCHEMA.objects) expect(o.sha256, o.name).toBe(o.sql === null ? null : sha256(o.sql))
  })

  it("the current code's steps up to v12 still produce exactly the v12 sqlite_master", async () => {
    const d = track(openNodeDriver())
    expect(await runMigrations(d, UP_TO_V12)).toBe(12)
    expect(strip(await schemaObjects(d))).toEqual(strip(V12_SCHEMA.objects))
  })

  it('a fresh install produces exactly the v13 golden sqlite_master', async () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(13)
    expect(V13_STEP.name).toBe('task_pictures')
    expect(V13_STEP.fkOff).toBeUndefined()
    const d = track(openNodeDriver())
    expect(await runMigrations(d, UP_TO_V13)).toBe(13)
    expect(strip(await schemaObjects(d))).toEqual(strip(V13_SCHEMA.objects))
  })

  it('v13 only adds columns: three ALTER TABLE ... ADD COLUMN, no new object, and only those tables and their update triggers change', () => {
    const statements = V13_STEP.sql!.split(';').map((s) => s.trim()).filter(Boolean)
    expect(statements).toHaveLength(3)
    for (const s of statements) expect(s).toMatch(/^ALTER TABLE (tasks|events|lists) ADD COLUMN /)
    const v12 = byName(V12_SCHEMA.objects)
    const v13 = byName(V13_SCHEMA.objects)
    expect(Object.keys(v13).sort()).toEqual(Object.keys(v12).sort())
    expect(Object.keys(v12).filter((k) => v13[k] !== v12[k]).sort()).toEqual([
      'table:events', 'table:lists', 'table:tasks', 'trigger:events_au', 'trigger:lists_au', 'trigger:tasks_au',
    ])
  })
})

describe("upgrading the owner's populated v12 database to v13", () => {
  it('keeps every row, kv key, change_log entry and sync row; each changed row is v13Row of itself; no timestamp moves', async () => {
    const db = await v12Database()
    const before = await snapshot(db)
    const logBefore = await changeLog(db)
    expect(before.tasks).toHaveLength(3)
    expect(before.events).toHaveLength(5)
    expect(logBefore.length).toBeGreaterThan(5)

    expect(await runMigrations(db, UP_TO_V13)).toBe(13)
    await expectHealthy(db)

    const after = await snapshot(db)
    expect(after).toEqual(upgraded(before))
    for (const r of after.tasks) expect(r).toMatchObject({ icon: null, updated_at: OLD })
    for (const r of after.events) expect(r).toMatchObject({ countdown: 0, updated_at: OLD })
    for (const r of after.lists) expect(r).toMatchObject({ color: null, updated_at: OLD })
    expect(await changeLog(db)).toEqual(logBefore)
    expect(decodeRow('events', after.events[0]).countdown).toBe(false)
  })

  it('rebuilds no table (same root pages) and ends with exactly the v13 golden schema', async () => {
    const db = await v12Database()
    const pages = await Promise.all(['tasks', 'events', 'lists'].map((t) => rootPage(db, t)))
    await runMigrations(db, UP_TO_V13)
    expect(await Promise.all(['tasks', 'events', 'lists'].map((t) => rootPage(db, t)))).toEqual(pages)
    expect(byName(await schemaObjects(db))).toEqual(byName(V13_SCHEMA.objects))
  })

  it('a change of only a new column is logged once and moves updated_at; the same value again does nothing', async () => {
    const db = await v12Database()
    await runMigrations(db, UP_TO_V13)
    for (const [table, id, column, value] of [
      ['tasks', 't1', 'icon', '🦷'],
      ['events', 'e2', 'countdown', 1],
      ['lists', 'l1', 'color', '#336699'],
    ] as const) {
      await db.run('DELETE FROM change_log')
      await db.run(`UPDATE ${table} SET ${column} = ? WHERE id = ?`, [value, id])
      await db.run(`UPDATE ${table} SET ${column} = ? WHERE id = ?`, [value, id])
      expect(await ops(db), table).toEqual([`${table}:${id}:U`])
      expect((await db.get<{ updated_at: string }>(`SELECT updated_at FROM ${table} WHERE id = ?`, [id]))!.updated_at, table).not.toBe(OLD)
    }
  })

  it('a step that fails leaves the database at v12 with every row', async () => {
    const db = await v12Database()
    const before = await snapshot(db)
    const broken = [...UP_TO_V12, { ...V13_STEP, sql: `${V13_STEP.sql}\nALTER TABLE tasks ADD COLUMN icon TEXT;` }]
    await expect(runMigrations(db, broken)).rejects.toThrow(/Migration v13 \(task_pictures\) failed/)
    expect(await userVersion(db)).toBe(12)
    expect(await snapshot(db)).toEqual(before)
  })

  it.each([
    ['v1', buildShippedV1],
    ['v4', buildShippedV4],
    ['v9', buildShippedV9],
    ['v11', buildShippedV11],
  ] as const)('a %s database goes to v13 in one start: every task without a picture, every event no countdown, every list the default colour', async (_name, build) => {
    const d = track(openNodeDriver())
    await build(d)
    await seedCommon(d)
    const before = await snapshot(d)
    expect(await runMigrations(d, UP_TO_V13)).toBe(13)
    await expectHealthy(d)
    const after = await snapshot(d)
    for (const [t, column, value] of [['tasks', 'icon', null], ['events', 'countdown', 0], ['lists', 'color', null]] as const) {
      expect(after[t].map((r) => r.id)).toEqual(before[t].map((r) => r.id))
      // Every value the old version stored is still there, byte for byte.
      after[t].forEach((r, i) => expect(r).toMatchObject({ ...before[t][i], [column]: value }))
    }
  })
})

describe('the CHECKs', () => {
  it('take a picture of any length an emoji has, 0 or 1 for a countdown and a colour, and refuse the rest', async () => {
    const d = track(openNodeDriver())
    await runMigrations(d)
    await seedCommon(d)
    for (const icon of ['🦷', '🛏️', '🇳🇿', LONG_EMOJI, null]) {
      await d.run(`UPDATE tasks SET icon = ? WHERE id = 't1'`, [icon])
      expect((await d.get<{ icon: string | null }>(`SELECT icon FROM tasks WHERE id = 't1'`))!.icon).toBe(icon)
    }
    await expect(d.run(`UPDATE tasks SET icon = '' WHERE id = 't1'`)).rejects.toThrow(/CHECK/)
    await expect(d.run(`UPDATE tasks SET icon = ? WHERE id = 't1'`, ['🦷'.repeat(33)])).rejects.toThrow(/CHECK/)
    await expect(d.run(`UPDATE events SET countdown = 2 WHERE id = 'e1'`)).rejects.toThrow(/CHECK/)
    await expect(d.run(`UPDATE events SET countdown = NULL WHERE id = 'e1'`)).rejects.toThrow(/NOT NULL/)
    await expect(d.run(`UPDATE lists SET color = '' WHERE id = 'l1'`)).rejects.toThrow(/CHECK/)
  })
})

describe('v13Row', () => {
  it('adds the default, keeps a value the row has, and returns a row of another table as it is', () => {
    expect(v13Row('tasks', { id: 'a' })).toEqual({ id: 'a', icon: null })
    expect(v13Row('events', { id: 'a' })).toEqual({ id: 'a', countdown: 0 })
    expect(v13Row('lists', { id: 'a' })).toEqual({ id: 'a', color: null })
    const has = { id: 'a', icon: '🦷' }
    expect(v13Row('tasks', has)).toBe(has)
    const other = { id: 'a' }
    for (const t of ['meals', 'members', 'toString', 'constructor']) expect(v13Row(t, other)).toBe(other)
  })
})

// ---------------------------------------------------------------------------
// backups
// ---------------------------------------------------------------------------

/** A backup written by a database at a shipped schema: every table it had, labelled with its version. */
async function shippedBackup(version: number, build: (d: Driver) => Promise<void>) {
  const old = track(openNodeDriver())
  await build(old)
  await seedCommon(old)
  const tables: Record<string, Record<string, unknown>[]> = {}
  for (const t of BACKUP_TABLES) {
    if (await old.get(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`, [t])) tables[t] = await old.all(`SELECT * FROM "${t}" ORDER BY rowid`)
  }
  tables.kv = await old.all(`SELECT key, value FROM kv WHERE key = 'current_member_id'`)
  for (const r of tables.tasks) expect(r).not.toHaveProperty('icon')
  return { format: BACKUP_FORMAT, schemaVersion: version, appVersion: '1.0.0', exportedAt: '2026-12-01T00:00:00.000Z', tables }
}

async function v13Database(prefix = ''): Promise<TestDb> {
  const d = track(openNodeDriver())
  await runMigrations(d)
  await seedCommon(d, prefix)
  await d.exec(`
    INSERT INTO task_members (id, task_id, member_id) VALUES ('${prefix}tm1', '${prefix}t1', '${prefix}m2');
    INSERT INTO event_members (id, event_id, member_id) VALUES ('${prefix}em1', '${prefix}e1', '${prefix}m2');
  `)
  await d.run(`UPDATE tasks SET icon = ? WHERE id = ?`, ['🦷', `${prefix}t1`])
  await d.run(`UPDATE tasks SET icon = ? WHERE id = ?`, [LONG_EMOJI, `${prefix}t2`])
  await d.run(`UPDATE events SET countdown = 1 WHERE id = ?`, [`${prefix}e2`])
  await d.run(`UPDATE lists SET color = '#336699' WHERE id = ?`, [`${prefix}l1`])
  return d
}

describe('backup format 13', () => {
  it('BACKUP_UPGRADES[13] is v13Row on every tasks, events and lists row, and leaves other tables and odd input alone', () => {
    const members = [{ id: 'm1' }]
    const out = BACKUP_UPGRADES[13]({ tasks: [{ id: 'a' }, { id: 'b', icon: '🦷' }, 'junk'], events: [{ id: 'c' }], lists: 'junk', members })
    expect(out).toEqual({ tasks: [{ id: 'a', icon: null }, { id: 'b', icon: '🦷' }, 'junk'], events: [{ id: 'c', countdown: 0 }], lists: 'junk', members })
    expect(out.members).toBe(members)
    expect(BACKUP_UPGRADES[13]({})).toEqual({})
  })

  it('round-trips pictures, countdowns and list colours exactly, into a database with other data, and passes the pre-share check', async () => {
    const db = await v13Database()
    const pick = async (d: Driver) => Object.fromEntries(await Promise.all(BACKUP_TABLES.map(async (t) => [t, await d.all(`SELECT * FROM "${t}" ORDER BY id`)] as const)))
    const before = await pick(db)
    const exported = await exportBackup(db)
    const text = JSON.stringify(exported.backup)
    expect(exported.backup.schemaVersion).toBe(SCHEMA_VERSION)
    await expect(assertRestorable(db, exported, text)).resolves.toBeUndefined()
    const other = await v13Database('x-')
    await importBackup(other, text)
    expect(await pick(other)).toEqual(before)
    expect(await other.all('SELECT id, icon FROM tasks ORDER BY id')).toEqual([{ id: 't1', icon: '🦷' }, { id: 't2', icon: LONG_EMOJI }])
  })

  it.each([
    [1, buildShippedV1],
    [4, buildShippedV4],
    [9, buildShippedV9],
    [11, buildShippedV11],
    [12, buildShippedV12],
  ] as const)('a format %i backup restores with no pictures, no countdowns and default list colours, replacing those on this device', async (version, build) => {
    const backup = await shippedBackup(version, build)
    const db = await v13Database('x-')
    await importBackup(db, JSON.stringify(backup))
    expect(await db.all('SELECT id, icon FROM tasks ORDER BY id')).toEqual([{ id: 't1', icon: null }, { id: 't2', icon: null }])
    expect(await db.all('SELECT id, countdown FROM events ORDER BY id')).toEqual(['e1', 'e2', 'e3'].map((id) => ({ id, countdown: 0 })))
    expect(await db.all('SELECT id, color FROM lists ORDER BY id')).toEqual(['l1', 'l2'].map((id) => ({ id, color: null })))
    expect(await db.all('PRAGMA foreign_key_check')).toEqual([])
  })

  it('a damaged value refuses the backup with a plain message and changes nothing', async () => {
    for (const [table, column, value, message] of [
      ['tasks', 'icon', '', /a task has an invalid picture/],
      ['tasks', 'icon', '🦷'.repeat(33), /a task has an invalid picture/],
      ['tasks', 'icon', '🦷\n', /a task has an invalid picture/],
      ['tasks', 'icon', 5, /tasks\.icon must be text/],
      ['tasks', 'icon', '🦷\u0000', /tasks\.icon contains a NUL/],
      ['events', 'countdown', 2, /an event has an invalid countdown/],
      ['events', 'countdown', null, /an event has an invalid countdown/],
      ['lists', 'color', 'red', /a list has an invalid colour/],
    ] as const) {
      const db = await v13Database()
      const backup = await exportJson(db)
      const before = await snapshot(db)
      ;(backup.tables as Record<string, Record<string, unknown>[]>)[table][0][column] = value
      const err = await importBackup(db, JSON.stringify(backup)).catch((e: unknown) => e)
      expect(err, `${table}.${column}`).toBeInstanceOf(BackupError)
      expect((err as Error).message).toMatch(message)
      expect(await snapshot(db)).toEqual(before)
    }
  })

  it('a row from another device with a picture this build does not know still applies (the validator does not judge emoji)', async () => {
    const db = await v13Database()
    const row = (await db.get<Record<string, unknown>>(`SELECT * FROM tasks WHERE id = 't1'`))!
    const columns = await columnsOf(db, 'tasks')
    for (const icon of ['\u{1FAFF}', 'ab', 'x'.repeat(MAX_ICON_CODE_POINTS)]) {
      expect(validateRow('tasks', columns, { ...row, icon }, { sync: { rowId: 't1' } }).icon).toBe(icon)
    }
    // A shape 4 record carries the whole row: one without the column is refused, not guessed.
    const { icon: _icon, ...without } = row
    expect(() => validateRow('tasks', columns, without, { sync: { rowId: 't1' } })).toThrow(/no icon column/)
  })
})
