/**
 * "Keep the screen on" (#180): a setting of this device only. Off until somebody turns it on; never synced,
 * never in a backup, kept by a restore and cleared by Erase all data.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'

const secure = vi.hoisted(() => ({ store: new Map<string, string>() }))
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async (k: string) => void secure.store.delete(k),
  getItemAsync: async (k: string) => secure.store.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void secure.store.set(k, v),
}))

const { KV_KEYS, kvGet, kvSet } = await import('../db/kv')
const { BACKUP_KV_KEYS, eraseAll, exportJson, importBackup } = await import('../db/backup')
const { createRepos } = await import('../db/repos')
const { completeOnboarding } = await import('../onboarding/setup')
const { loadKeepScreenOn, saveKeepScreenOn } = await import('./store')

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  secure.store.clear()
  db = openNodeDriver()
  await runMigrations(db)
})
afterEach(() => db.close())

const input = { householdName: 'Home', timezone: 'UTC', members: [{ name: 'Admin', color: '#4F46E5', role: 'admin' as const }] }

describe('keep the screen on', () => {
  it('is off on a device that never chose, and reading it stores nothing', async () => {
    expect(await loadKeepScreenOn(db)).toBe(false)
    expect(await kvGet(db, KV_KEYS.keepScreenOn)).toBeNull()
  })

  it('is stored, both ways; anything but "1" reads as off', async () => {
    await saveKeepScreenOn(db, true)
    expect(await loadKeepScreenOn(db)).toBe(true)
    await saveKeepScreenOn(db, false)
    expect(await loadKeepScreenOn(db)).toBe(false)
    await kvSet(db, KV_KEYS.keepScreenOn, 'yes')
    expect(await loadKeepScreenOn(db)).toBe(false)
  })

  it('is never written to change_log, so household sync never sends it', async () => {
    await db.run('DELETE FROM change_log')
    await saveKeepScreenOn(db, true)
    expect(await db.all('SELECT * FROM change_log')).toEqual([])
  })

  it('is not in a backup, and a restore keeps this device\'s own answer', async () => {
    expect([...BACKUP_KV_KEYS]).not.toContain(KV_KEYS.keepScreenOn)
    await completeOnboarding(createRepos(db), db, input, 'shared')
    await saveKeepScreenOn(db, true)
    const backup = await exportJson(db, { appVersion: '1.0.0' })
    expect((backup.tables.kv ?? []).map((r) => r.key)).not.toContain(KV_KEYS.keepScreenOn)

    const other = openNodeDriver()
    try {
      await runMigrations(other)
      await importBackup(other, JSON.stringify(backup))
      expect(await loadKeepScreenOn(other)).toBe(false)
      await saveKeepScreenOn(other, true)
      await importBackup(other, JSON.stringify(backup))
      expect(await loadKeepScreenOn(other)).toBe(true)
    } finally {
      other.close()
    }
  })

  it('is cleared by Erase all data', async () => {
    await saveKeepScreenOn(db, true)
    await eraseAll(db)
    expect(await loadKeepScreenOn(db)).toBe(false)
  })
})

describe('one owner of the screen', () => {
  const mobile = resolve(import.meta.dirname, '../..')
  const sources = ['app', 'components', 'contexts', 'hooks', 'lib', 'modules'].flatMap((dir) =>
    readdirSync(join(mobile, dir), { recursive: true })
      .map((name) => `${dir}/${String(name)}`)
      .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path) && !path.includes('node_modules/'))
  )

  it('only hooks/useIdle.ts switches keep-awake', () => {
    expect(sources.length).toBeGreaterThan(100)
    const users = sources.filter((path) => /['"]expo-keep-awake['"]/.test(readFileSync(join(mobile, path), 'utf8')))
    expect(users).toEqual(['hooks/useIdle.ts'])
  })
})
