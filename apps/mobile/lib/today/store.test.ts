/**
 * "Show Today" (docs/specs/today-screen.md 6): a setting of this device only. Off until somebody turns it on; never
 * synced, never in a backup, kept by a restore and cleared by Erase all data.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'
import { parseTodaySettings, showsToday } from './settings'

vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => {}, getItemAsync: async () => null, setItemAsync: async () => {} }))

const { KV_KEYS, kvGet, kvSet } = await import('../db/kv')
const { BACKUP_KV_KEYS, eraseAll, exportJson, importBackup } = await import('../db/backup')
const { createRepos } = await import('../db/repos')
const { completeOnboarding } = await import('../onboarding/setup')
const { loadTodaySettings, saveTodaySettings } = await import('./store')

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
})
afterEach(() => db.close())

describe('today.device', () => {
  it('a device that never chose: nothing chosen, and reading it stores nothing', async () => {
    expect(await loadTodaySettings(db)).toEqual({})
    expect(await kvGet(db, KV_KEYS.todayDevice)).toBeNull()
  })

  it('is stored, both ways', async () => {
    for (const show of [true, false]) {
      await saveTodaySettings(db, { show })
      expect(await loadTodaySettings(db)).toEqual({ show })
    }
  })

  it('a broken value counts as not chosen', async () => {
    for (const raw of ['', 'yes', '{', 'null', 'true', '1', '[]', '{}', '{"show":"true"}', '{"show":1}', '{"show":null}']) {
      expect(parseTodaySettings(raw), raw).toEqual({})
    }
    expect(parseTodaySettings(null)).toEqual({})
    expect(parseTodaySettings('{"show":true,"later":{"x":1}}')).toEqual({ show: true })
    await kvSet(db, KV_KEYS.todayDevice, '{broken')
    expect(await loadTodaySettings(db)).toEqual({})
  })

  it('is never written to change_log, so household sync never sends it', async () => {
    await db.run('DELETE FROM change_log')
    await saveTodaySettings(db, { show: true })
    expect(await db.all('SELECT * FROM change_log')).toEqual([])
  })

  it("is not in a backup, and a restore keeps this device's own answer", async () => {
    expect([...BACKUP_KV_KEYS]).not.toContain(KV_KEYS.todayDevice)
    const input = { householdName: 'Home', timezone: 'UTC', members: [{ name: 'Admin', color: '#4F46E5', role: 'admin' as const }] }
    await completeOnboarding(createRepos(db), db, input, 'shared')
    await saveTodaySettings(db, { show: true })
    const backup = await exportJson(db, { appVersion: '1.0.0' })
    expect(JSON.stringify(backup)).not.toContain(KV_KEYS.todayDevice)

    const other = openNodeDriver()
    try {
      await runMigrations(other)
      await importBackup(other, JSON.stringify(backup))
      expect(await loadTodaySettings(other)).toEqual({})
      await saveTodaySettings(other, { show: true })
      await importBackup(other, JSON.stringify(backup))
      expect(await loadTodaySettings(other)).toEqual({ show: true })
    } finally {
      other.close()
    }
  })

  it('is cleared by Erase all data', async () => {
    await saveTodaySettings(db, { show: true })
    await eraseAll(db)
    expect(await loadTodaySettings(db)).toEqual({})
  })
})

it('Today shows on an iPad that turned it on, and nowhere else', () => {
  expect(showsToday({ show: true }, { isPad: true })).toBe(true)
  expect(showsToday({ show: true }, { isPad: false })).toBe(false)
  expect(showsToday({ show: false }, { isPad: true })).toBe(false)
  expect(showsToday({}, { isPad: true })).toBe(false)
})
