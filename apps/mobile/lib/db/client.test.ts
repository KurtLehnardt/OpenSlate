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
    expect(await d.get('SELECT count(*) AS n FROM change_log')).toEqual({ n: 10 })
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
