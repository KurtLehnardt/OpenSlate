import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Driver } from './driver'
import { CHANGE_LOG_COMPACT_THRESHOLD, SCHEMA_VERSION, runMigrations } from './migrations'
import { openNodeDriver } from './testing/node-driver'

const expo = vi.hoisted(() => ({
  next: null as Driver | null,
  deleteLegacyDatabase: vi.fn(async () => true),
}))

const secureDeletes = vi.hoisted(() => [] as string[])
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async (key: string) => {
    secureDeletes.push(key)
  },
  getItemAsync: async () => null, // ensureFreshInstallSecureReset verifies the keys are gone
}))

vi.mock('./expo-driver', () => ({
  openExpoDriver: async () => expo.next,
  deleteLegacyDatabase: expo.deleteLegacyDatabase,
}))

const { getDb, getRepos, resetDbForTests } = await import('./client')
const { KV_KEYS, SECURE_KEYS, kvGet } = await import('./kv')

afterEach(() => {
  resetDbForTests(null)
  expo.deleteLegacyDatabase.mockClear()
})

describe('getDb', () => {
  it('migrates on open and never deletes the legacy skylite.db', async () => {
    const node = openNodeDriver()
    expo.next = node
    const d = await getDb()
    expect(d).toBe(node)
    expect(await d.get('PRAGMA user_version')).toEqual({ user_version: SCHEMA_VERSION })
    expect(expo.deleteLegacyDatabase).not.toHaveBeenCalled()
    node.close()
  })

  it('clears the Keychain PIN state once for a fresh database, not on later opens', async () => {
    secureDeletes.length = 0
    const node = openNodeDriver()
    expo.next = node
    const d = await getDb()
    expect(secureDeletes.sort()).toEqual(Object.values(SECURE_KEYS).sort())
    expect(await kvGet(d, KV_KEYS.secureResetDone)).toBe('1')
    // Next launch, same database file: nothing is cleared.
    resetDbForTests(null)
    secureDeletes.length = 0
    expo.next = node
    await getDb()
    expect(secureDeletes).toEqual([])
    node.close()
  })

  it('compacts an oversized change_log at startup', async () => {
    const node = openNodeDriver()
    await runMigrations(node)
    const rows = Array.from({ length: CHANGE_LOG_COMPACT_THRESHOLD + 1 }, (_, i) => ['lists', `r${i % 10}`, 'U'])
    await node.batch('INSERT INTO change_log (table_name, row_id, op) VALUES (?, ?, ?)', rows)
    expo.next = node
    const d = await getDb()
    expect(await d.get('SELECT count(*) AS n FROM change_log')).toEqual({ n: 20 }) // the first and the last of each row
    node.close()
  })
})

describe('getDb pantry key check', () => {
  const seed = async (node: Driver) => {
    await runMigrations(node)
    await node.exec(`
      INSERT INTO households (id, name) VALUES ('h1', 'Home');
      INSERT INTO pantry_items (id, household_id, name, name_key, created_at) VALUES
        ('p1', 'h1', 'Eggs', 'eggs', '2026-01-01T00:00:00.000Z'),
        ('p2', 'h1', 'Egg', 'egg', '2026-02-01T00:00:00.000Z');
      INSERT INTO kv (key, value) VALUES ('pantry.keyVersion', '0');
    `)
  }

  it('re-keys and merges at startup when the stored key version differs, then stamps it', async () => {
    const node = openNodeDriver()
    await seed(node)
    expo.next = node
    const d = await getDb()
    expect(await d.all('SELECT id, name_key FROM pantry_items')).toEqual([{ id: 'p1', name_key: 'egg' }])
    expect(await kvGet(d, KV_KEYS.pantryKeyVersion)).toBe('1')
    node.close()
  })

  it('a failing re-key does not stop the app from opening and changes nothing', async () => {
    const node = openNodeDriver()
    await seed(node)
    await node.exec(`CREATE TRIGGER boom BEFORE DELETE ON pantry_items BEGIN SELECT RAISE(ABORT, 'boom'); END`)
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    expo.next = node
    const d = await getDb()
    expect(await d.all('SELECT name_key FROM pantry_items ORDER BY id')).toEqual([{ name_key: 'eggs' }, { name_key: 'egg' }])
    expect(await kvGet(d, KV_KEYS.pantryKeyVersion)).toBe('0')
    expect(err).toHaveBeenCalled()
    err.mockRestore()
    node.close()
  })
})

describe('getRepos', () => {
  it('returns one repos object per driver, without a raw driver on it', async () => {
    const node = openNodeDriver()
    expo.next = node
    const a = await getRepos()
    expect(await getRepos()).toBe(a)
    for (const key of ['run', 'all', 'get', 'exec', 'batch', 'driver', 'db']) expect(key in a).toBe(false)
    node.close()
  })
})
