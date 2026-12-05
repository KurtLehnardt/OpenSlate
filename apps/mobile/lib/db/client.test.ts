import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Driver } from './driver'
import { CHANGE_LOG_COMPACT_THRESHOLD, runMigrations } from './migrations'
import { openNodeDriver } from './testing/node-driver'

const expo = vi.hoisted(() => ({
  next: null as Driver | null,
  deleteLegacyDatabase: vi.fn(async () => true),
}))

vi.mock('./expo-driver', () => ({
  openExpoDriver: async () => expo.next,
  deleteLegacyDatabase: expo.deleteLegacyDatabase,
}))

const { getDb, getRepos, resetDbForTests } = await import('./client')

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
    expect(await d.get('PRAGMA user_version')).toEqual({ user_version: 1 })
    expect(expo.deleteLegacyDatabase).not.toHaveBeenCalled()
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
