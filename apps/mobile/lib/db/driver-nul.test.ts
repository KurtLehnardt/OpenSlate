import { afterEach, describe, expect, it } from 'vitest'
import { INGREDIENT_KEY_VERSION } from '@skylite/shared'
import { NUL_PARAM_MESSAGE, createDriver, type Connection, type SqlParams } from './driver'
import { KV_KEYS } from './kv-keys'
import { runMigrations } from './migrations'
import { ensurePantryKeys, parkedKey } from './pantry-keys'
import { pantryNameKey } from '../pantry-key'
import { openNodeConnection } from './testing/node-driver'

/** Text cut at the first NUL, as expo-sqlite on iOS binds it (C string, length -1). */
const cut = (params: SqlParams): SqlParams => params.map((p) => (typeof p === 'string' ? p.split('\u0000')[0] : p))

function iosLikeConnection() {
  const inner = openNodeConnection()
  const conn: Connection & { close(): void } = {
    ...inner,
    run: (sql, params) => inner.run(sql, cut(params)),
    all: (sql, params) => inner.all(sql, cut(params)),
    get: (sql, params) => inner.get(sql, cut(params)),
    batch: (sql, rows) => inner.batch!(sql, rows.map(cut)),
    close: () => inner.close(),
  }
  return conn
}

let conn: ReturnType<typeof iosLikeConnection> | null = null
afterEach(() => {
  conn?.close()
  conn = null
})

describe('NUL in bound text', () => {
  it('the driver rejects it in run, get, all and batch, top-level and inside a transaction', async () => {
    conn = iosLikeConnection()
    const d = createDriver(conn)
    await d.exec('CREATE TABLE t (v TEXT)')
    await expect(d.run('INSERT INTO t VALUES (?)', ['a\u0000b'])).rejects.toThrow(NUL_PARAM_MESSAGE)
    await expect(d.get('SELECT ?', ['a\u0000b'])).rejects.toThrow(NUL_PARAM_MESSAGE)
    await expect(d.all('SELECT ?', ['\u0000'])).rejects.toThrow(NUL_PARAM_MESSAGE)
    await expect(d.batch('INSERT INTO t VALUES (?)', [['ok'], ['x\u0000']])).rejects.toThrow(NUL_PARAM_MESSAGE)
    expect(await d.all('SELECT * FROM t')).toEqual([]) // the batch is atomic
    await d.tx(async (t) => {
      await expect(t.run('INSERT INTO t VALUES (?)', ['a\u0000b'])).rejects.toThrow(NUL_PARAM_MESSAGE)
      await t.run('INSERT INTO t VALUES (?)', ['fine']) // the transaction is still usable
    })
    expect(await d.all('SELECT * FROM t')).toEqual([{ v: 'fine' }])
  })

  it('the iOS-like connection really cuts at NUL (so the test below is meaningful)', async () => {
    conn = iosLikeConnection()
    expect(await conn!.get('SELECT ? AS v', ['ab\u0000cd'])).toEqual({ v: 'ab' })
  })

  it('a re-key with swapped and colliding keys works on a connection that cuts text at NUL', async () => {
    conn = iosLikeConnection()
    const d = createDriver(conn)
    await runMigrations(d)
    await d.exec(`
      INSERT INTO households (id, name) VALUES ('h1', 'Home');
      INSERT INTO pantry_items (id, household_id, name, name_key, quantity, created_at, updated_at) VALUES
        ('s1', 'h1', 'Rice', 'milk', NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
        ('s2', 'h1', 'Milk', 'rice', NULL, '2026-01-02T00:00:00.000Z', '2026-01-02T00:00:00.000Z'),
        ('s3', 'h1', 'Eggs', 'eggs', '6', '2026-01-03T00:00:00.000Z', '2026-01-03T00:00:00.000Z'),
        ('s4', 'h1', 'Egg', 'egg', '6', '2026-01-04T00:00:00.000Z', '2026-01-04T00:00:00.000Z');
      INSERT INTO kv (key, value) VALUES ('${KV_KEYS.pantryKeyVersion}', '0');
    `)
    expect(await ensurePantryKeys(d)).toEqual({ rekeyed: 3, merged: 1 })
    expect(await d.all('SELECT id, name_key, quantity FROM pantry_items ORDER BY id')).toEqual([
      { id: 's1', name_key: 'rice', quantity: null },
      { id: 's2', name_key: 'milk', quantity: null },
      { id: 's3', name_key: 'egg', quantity: '12' },
    ])
    expect(await d.get('SELECT value FROM kv WHERE key = ?', [KV_KEYS.pantryKeyVersion])).toEqual({
      value: String(INGREDIENT_KEY_VERSION.storage),
    })
  })
})

describe('the parked key', () => {
  it('is printable, has no NUL, and is never a key pantryNameKey can produce', () => {
    const parked = parkedKey('0f9c1b2e-1234-4abc-9def-001122334455')
    expect(parked).toBe('#rekey:0f9c1b2e-1234-4abc-9def-001122334455')
    expect(parked).not.toContain('\u0000')
    // pantryNameKey turns punctuation into spaces, so no name yields a '#'
    for (const name of [parked, '#rekey:abc', '#', '##rekey:x', 'rekey 0f9c1b2e', 'a#b', '#1 sauce', 'C# major']) {
      expect(pantryNameKey(name)).not.toContain('#')
      expect(pantryNameKey(name)).not.toBe(parked)
    }
  })
})
