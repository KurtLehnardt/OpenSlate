import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from './db/migrations'
import { openNodeDriver } from './db/testing/node-driver'

// kv.ts imports expo-secure-store (native); collapsed-state code never touches it.
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => {},
  getItemAsync: async () => null,
}))

const { KV_KEYS, kvSet } = await import('./db/kv')
const { loadCollapsedGroups, saveCollapsedGroups } = await import('./tasks-group-state')
const { BACKUP_KV_KEYS } = await import('./db/backup')

describe('collapsed Tasks sections (kv)', () => {
  let db: ReturnType<typeof openNodeDriver>
  beforeEach(async () => {
    db = openNodeDriver()
    await runMigrations(db)
  })
  afterEach(() => db.close())

  it('starts with every section open', async () => {
    expect((await loadCollapsedGroups(db)).size).toBe(0)
  })

  it('saves and loads, overwriting the previous set', async () => {
    await saveCollapsedGroups(db, new Set(['h1:c:school', 'h1:none']))
    expect(await loadCollapsedGroups(db)).toEqual(new Set(['h1:c:school', 'h1:none']))
    await saveCollapsedGroups(db, new Set())
    expect((await loadCollapsedGroups(db)).size).toBe(0)
    expect(await db.get(`SELECT count(*) AS n FROM kv WHERE key = 'tasks.collapsedGroups'`)).toEqual({ n: 1 })
  })

  it('ignores a corrupt stored value', async () => {
    await kvSet(db, KV_KEYS.tasksCollapsedGroups, '{broken')
    expect((await loadCollapsedGroups(db)).size).toBe(0)
  })

  it('stays on this device: not in backups', () => {
    expect((BACKUP_KV_KEYS as readonly string[]).includes(KV_KEYS.tasksCollapsedGroups)).toBe(false)
  })
})
