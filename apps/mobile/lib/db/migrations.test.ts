import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Driver } from './driver'
import { MIGRATIONS, SCHEMA_VERSION, SYNCED_TABLES, runMigrations } from './migrations'
import { decodeRow, encodeRow } from './rows'
import { openNodeDriver } from './testing/node-driver'

// The real module pulls in react-native; Node already has crypto.getRandomValues.
vi.mock('react-native-get-random-values', () => ({}))

const { generateId } = await import('../utils')

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const ISO_Z = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const OLD = '2000-01-01T00:00:00.000Z'

let db: ReturnType<typeof openNodeDriver>

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
})
afterEach(() => db.close())

async function seed(d: Driver) {
  await d.run(`INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'America/Denver')`)
  await d.run(`INSERT INTO members (id, household_id, name, role, color) VALUES ('m1', 'h1', 'Ann', 'admin', '#f00')`)
  await d.run(
    `INSERT INTO events (id, household_id, member_id, title, start_time) VALUES ('e1', 'h1', 'm1', 'Soccer', '2026-12-05T09:00:00')`
  )
}

const pragma = async (name: string) =>
  Object.values((await db.get<Record<string, unknown>>(`PRAGMA ${name}`)) ?? {})[0]

describe('schema v1', () => {
  it('reaches user_version = 1 on a fresh database', async () => {
    expect(SCHEMA_VERSION).toBe(1)
    expect(await pragma('user_version')).toBe(1)
  })

  it('creates every table', async () => {
    const rows = await db.all<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`
    )
    const names = rows.map((r) => r.name).sort()
    expect(names).toEqual(
      [...SYNCED_TABLES, 'notification_prefs', 'kv', 'change_log'].sort()
    )
    expect(names.length).toBeGreaterThanOrEqual(14)
  })

  it('runs with foreign_keys on, synchronous NORMAL and recursive_triggers off', async () => {
    expect(await pragma('foreign_keys')).toBe(1)
    expect(await pragma('synchronous')).toBe(1) // NORMAL
    expect(await pragma('recursive_triggers')).toBe(0)
  })

  it('is a no-op when run again', async () => {
    const before = await db.get<{ n: number }>(`SELECT count(*) AS n FROM sqlite_master`)
    const deviceId = await db.get<{ value: string }>(`SELECT value FROM kv WHERE key = 'device_id'`)
    expect(await runMigrations(db)).toBe(1)
    expect(await db.get(`SELECT count(*) AS n FROM sqlite_master`)).toEqual(before)
    expect(await db.get(`SELECT value FROM kv WHERE key = 'device_id'`)).toEqual(deviceId)
  })

  it('seeds a v4 device_id in kv', async () => {
    const row = await db.get<{ value: string }>(`SELECT value FROM kv WHERE key = 'device_id'`)
    expect(row?.value).toMatch(UUID_V4)
  })

  it('rolls a failing step back and leaves user_version unchanged', async () => {
    const fresh = openNodeDriver()
    await runMigrations(fresh)
    const bad = [...MIGRATIONS, { v: 2, sql: `CREATE TABLE ok_table (x); SELECT * FROM no_such_table;` }]
    await expect(runMigrations(fresh, bad)).rejects.toThrow()
    expect(
      Object.values((await fresh.get<Record<string, unknown>>('PRAGMA user_version')) ?? {})[0]
    ).toBe(1)
    expect(await fresh.get(`SELECT name FROM sqlite_master WHERE name = 'ok_table'`)).toBeNull()
    fresh.close()
  })

  it('refuses a gap in the migration list', async () => {
    const fresh = openNodeDriver()
    await expect(runMigrations(fresh, [{ v: 2, sql: 'SELECT 1' }])).rejects.toThrow(/gap/)
    fresh.close()
  })
})

describe('constraints', () => {
  beforeEach(() => seed(db))

  it('cascades a household delete to members and events', async () => {
    await db.run(`DELETE FROM households WHERE id = 'h1'`)
    expect(await db.get(`SELECT count(*) AS n FROM members`)).toEqual({ n: 0 })
    expect(await db.get(`SELECT count(*) AS n FROM events`)).toEqual({ n: 0 })
  })

  it('sets events.member_id to null when the member is deleted', async () => {
    await db.run(`DELETE FROM members WHERE id = 'm1'`)
    expect(await db.get(`SELECT member_id FROM events WHERE id = 'e1'`)).toEqual({ member_id: null })
  })

  it('rejects a bad member role', async () => {
    await expect(
      db.run(`INSERT INTO members (id, household_id, name, role, color) VALUES ('m2', 'h1', 'X', 'owner', '#000')`)
    ).rejects.toThrow(/CHECK/)
  })

  it('rejects star_value outside 0..100', async () => {
    for (const v of [-1, 101]) {
      await expect(
        db.run(`INSERT INTO tasks (id, household_id, title, star_value) VALUES (?, 'h1', 'T', ?)`, [`t${v}`, v])
      ).rejects.toThrow(/CHECK/)
    }
    await db.run(`INSERT INTO tasks (id, household_id, title, star_value) VALUES ('t100', 'h1', 'T', 100)`)
  })

  it('rejects a bad redemption status and a non-positive star_cost', async () => {
    await expect(
      db.run(`INSERT INTO rewards (id, household_id, title, star_cost) VALUES ('r0', 'h1', 'Free', 0)`)
    ).rejects.toThrow(/CHECK/)
    await db.run(`INSERT INTO rewards (id, household_id, title, star_cost) VALUES ('r1', 'h1', 'Toy', 5)`)
    await expect(
      db.run(
        `INSERT INTO reward_redemptions (id, reward_id, member_id, stars_spent, status) VALUES ('x', 'r1', 'm1', 5, 'done')`
      )
    ).rejects.toThrow(/CHECK/)
  })

  it('allows only one household', async () => {
    await expect(db.run(`INSERT INTO households (id, name) VALUES ('h2', 'Other')`)).rejects.toThrow(/UNIQUE/)
  })

  it('allows one meal per household/date/meal_type', async () => {
    const sql = `INSERT INTO meals (id, household_id, date, meal_type, title) VALUES (?, 'h1', '2026-12-05', 'dinner', 'Tacos')`
    await db.run(sql, ['meal1'])
    await expect(db.run(sql, ['meal2'])).rejects.toThrow(/UNIQUE/)
  })

  it('keeps notification_prefs to the single device row', async () => {
    await db.run(`INSERT INTO notification_prefs DEFAULT VALUES`)
    await expect(db.run(`INSERT INTO notification_prefs (id) VALUES ('other')`)).rejects.toThrow(/CHECK/)
  })
})

describe('sync readiness', () => {
  beforeEach(() => seed(db))

  it('bumps updated_at on UPDATE unless the statement set it', async () => {
    await db.run(`UPDATE events SET updated_at = ? WHERE id = 'e1'`, [OLD])
    expect(await db.get(`SELECT updated_at FROM events WHERE id = 'e1'`)).toEqual({ updated_at: OLD })

    await db.run(`UPDATE events SET title = 'Practice' WHERE id = 'e1'`)
    const row = await db.get<{ updated_at: string }>(`SELECT updated_at FROM events WHERE id = 'e1'`)
    expect(row?.updated_at).not.toBe(OLD)
    expect(row?.updated_at).toMatch(ISO_Z)
  })

  it('writes I/U/D rows to change_log with the right table and id', async () => {
    await db.run(`DELETE FROM change_log`)
    await db.run(`INSERT INTO lists (id, household_id, name) VALUES ('l1', 'h1', 'Groceries')`)
    await db.run(`INSERT INTO list_items (id, list_id, text) VALUES ('li1', 'l1', 'Milk')`)
    await db.run(`UPDATE list_items SET checked = 1 WHERE id = 'li1'`)
    await db.run(`DELETE FROM lists WHERE id = 'l1'`) // cascades to li1

    const log = await db.all<{ table_name: string; row_id: string; op: string; at: string }>(
      `SELECT table_name, row_id, op, at FROM change_log ORDER BY seq`
    )
    expect(log.map(({ table_name, row_id, op }) => [table_name, row_id, op])).toEqual([
      ['lists', 'l1', 'I'],
      ['list_items', 'li1', 'I'],
      ['list_items', 'li1', 'U'], // exactly one, despite the touch UPDATE
      ['list_items', 'li1', 'D'],
      ['lists', 'l1', 'D'],
    ])
    for (const r of log) expect(r.at).toMatch(ISO_Z)
  })

  it('does not log kv or notification_prefs', async () => {
    await db.run(`DELETE FROM change_log`)
    await db.run(`INSERT INTO kv (key, value) VALUES ('k', 'v')`)
    await db.run(`INSERT INTO notification_prefs DEFAULT VALUES`)
    await db.run(`UPDATE notification_prefs SET task_digest = 0`)
    expect(await db.get(`SELECT count(*) AS n FROM change_log`)).toEqual({ n: 0 })
  })

  it('has an I/U/D trigger trio on every synced table', async () => {
    const rows = await db.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'trigger'`)
    const names = new Set(rows.map((r) => r.name))
    for (const t of SYNCED_TABLES) {
      for (const s of ['ai', 'au', 'ad']) expect(names.has(`${t}_${s}`)).toBe(true)
    }
  })
})

describe('driver transactions', () => {
  beforeEach(() => seed(db))

  it('rolls back the whole transaction on error', async () => {
    await expect(
      db.tx(async (t) => {
        await t.run(`UPDATE events SET title = 'Changed' WHERE id = 'e1'`)
        throw new Error('boom')
      })
    ).rejects.toThrow('boom')
    expect(await db.get(`SELECT title FROM events WHERE id = 'e1'`)).toEqual({ title: 'Soccer' })
  })

  it('rolls back only the inner savepoint of a nested tx', async () => {
    const result = await db.tx(async (t) => {
      await t.run(`UPDATE events SET title = 'Outer' WHERE id = 'e1'`)
      await t
        .tx(async (inner) => {
          await inner.run(`UPDATE events SET location = 'Gym' WHERE id = 'e1'`)
          throw new Error('inner')
        })
        .catch(() => undefined)
      return 'done'
    })
    expect(result).toBe('done')
    expect(await db.get(`SELECT title, location FROM events WHERE id = 'e1'`)).toEqual({
      title: 'Outer',
      location: null,
    })
  })

  it('keeps foreign keys enforced inside a transaction', async () => {
    await db.tx(async (t) => {
      await t.run(`DELETE FROM members WHERE id = 'm1'`)
    })
    expect(await db.get(`SELECT member_id FROM events WHERE id = 'e1'`)).toEqual({ member_id: null })
  })

  it('serialises statements issued while a transaction is open', async () => {
    const order: string[] = []
    const tx = db.tx(async (t) => {
      await t.run(`UPDATE events SET title = 'A' WHERE id = 'e1'`)
      await new Promise((r) => setTimeout(r, 5))
      order.push('tx')
    })
    const read = db.get<{ title: string }>(`SELECT title FROM events WHERE id = 'e1'`).then((r) => {
      order.push('read')
      return r
    })
    await Promise.all([tx, read])
    expect(order).toEqual(['tx', 'read'])
    expect(await read).toEqual({ title: 'A' })
  })
})

describe('rows', () => {
  beforeEach(() => seed(db))

  it('decodes booleans and JSON and fills Postgres-only fields', async () => {
    await db.run(`UPDATE events SET all_day = 1, exdates = '["2026-12-12T09:00:00"]' WHERE id = 'e1'`)
    const raw = await db.get<Record<string, unknown>>(`SELECT * FROM events WHERE id = 'e1'`)
    const ev = decodeRow('events', raw!)
    expect(ev.all_day).toBe(true)
    expect(ev.exdates).toEqual(['2026-12-12T09:00:00'])
    expect(ev.google_event_id).toBeNull()

    const hh = decodeRow('households', (await db.get<Record<string, unknown>>(`SELECT * FROM households`))!)
    expect(hh.settings).toEqual({})
    expect(hh.parental_lock_pin_hash).toBeNull()
    expect('singleton' in hh).toBe(false)
  })

  it('encodes booleans and JSON and drops unknown columns', () => {
    expect(
      encodeRow('recipes', { title: 'Soup', tags: ['quick'], ingredients: [], instructions: ['boil'] })
    ).toEqual({ title: 'Soup', tags: '["quick"]', ingredients: '[]', instructions: '["boil"]' })
    expect(encodeRow('members', { name: 'Ann', user_id: 'u1', email: null })).toEqual({ name: 'Ann' })
    expect(encodeRow('list_items', { checked: true, sort_order: 2 })).toEqual({ checked: 1, sort_order: 2 })
  })
})

describe('generateId', () => {
  it('returns unique 36-char v4 uuids', () => {
    const ids = new Set<string>()
    for (let i = 0; i < 1000; i++) {
      const id = generateId()
      expect(id).toHaveLength(36)
      expect(id).toMatch(UUID_V4)
      ids.add(id)
    }
    expect(ids.size).toBe(1000)
  })
})
