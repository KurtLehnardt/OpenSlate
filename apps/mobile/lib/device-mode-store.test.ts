/**
 * The shared display setting in kv (issue #366): asked in onboarding for a new
 * install, migrated once for an existing install (iPad shared, iPhone
 * personal, with a one-time notice), this device only: never synced, never in
 * a backup, and kept by a restore.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from './db/migrations'
import { openNodeDriver } from './db/testing/node-driver'

const secure = vi.hoisted(() => ({ store: new Map<string, string>() }))
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async (k: string) => void secure.store.delete(k),
  getItemAsync: async (k: string) => secure.store.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void secure.store.set(k, v),
}))

const { KV_KEYS, kvGet, kvSet } = await import('./db/kv')
const { BACKUP_KV_KEYS, exportJson, importBackup } = await import('./db/backup')
const { createRepos } = await import('./db/repos')
const { completeOnboarding, finishOnboarding, saveOnboarding, WIZARD_STEPS } = await import('./onboarding/setup')
const { acknowledgeDeviceModeNotice, loadDeviceMode, saveDeviceMode, storedDeviceMode } = await import('./device-mode-store')

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  secure.store.clear()
  db = openNodeDriver()
  await runMigrations(db)
})
afterEach(() => db.close())

const input = { householdName: 'Home', timezone: 'Pacific/Auckland', members: [{ name: 'Mum', color: '#4F46E5', role: 'admin' as const }] }

describe('an existing install (onboarding done before this setting)', () => {
  it('an iPad becomes a shared display, stored once, with the notice owed', async () => {
    await kvSet(db, KV_KEYS.onboardingComplete, '1')
    expect(await loadDeviceMode(db, { isPad: true })).toEqual({ mode: 'shared', notice: true })
    expect(await kvGet(db, KV_KEYS.deviceMode)).toBe('shared')
    expect(await kvGet(db, KV_KEYS.deviceModeNotice)).toBe('1')
    // Read again: the stored value, no second migration, the notice still owed until it is read.
    expect(await loadDeviceMode(db, { isPad: false })).toEqual({ mode: 'shared', notice: true })
  })

  it('an iPhone stays personal, with the notice offering to change it', async () => {
    await kvSet(db, KV_KEYS.onboardingComplete, '1')
    expect(await loadDeviceMode(db, { isPad: false })).toEqual({ mode: 'personal', notice: true })
    expect(await storedDeviceMode(db)).toBe('personal')
  })

  it('"OK" acknowledges the notice and keeps the mode; choosing a mode also ends it', async () => {
    await kvSet(db, KV_KEYS.onboardingComplete, '1')
    await loadDeviceMode(db, { isPad: true })
    await acknowledgeDeviceModeNotice(db)
    expect(await loadDeviceMode(db, { isPad: true })).toEqual({ mode: 'shared', notice: false })

    await kvSet(db, KV_KEYS.deviceModeNotice, '1')
    expect(await saveDeviceMode(db, 'personal')).toBe('personal')
    expect(await loadDeviceMode(db, { isPad: true })).toEqual({ mode: 'personal', notice: false })
  })

  it('a junk value is refused on save and read as nothing stored', async () => {
    await expect(saveDeviceMode(db, 'wall' as never)).rejects.toThrow(/Unknown device mode/)
    await kvSet(db, KV_KEYS.deviceMode, 'wall')
    expect(await storedDeviceMode(db)).toBe('personal')
  })
})

describe('a new install', () => {
  it('writes nothing before onboarding finishes, and an action reads the stricter personal rule', async () => {
    expect(await loadDeviceMode(db, { isPad: true })).toEqual({ mode: 'shared', notice: false })
    expect(await kvGet(db, KV_KEYS.deviceMode)).toBeNull()
    expect(await storedDeviceMode(db)).toBe('personal')
  })

  it('onboarding asks where the device lives, before the reminders step', () => {
    expect(WIZARD_STEPS).toEqual(['household', 'members', 'pin', 'device', 'notifications'])
  })

  it('Finish stores the answer with no notice owed', async () => {
    await completeOnboarding(createRepos(db), db, input, 'shared')
    expect(await kvGet(db, KV_KEYS.onboardingComplete)).toBe('1')
    expect(await loadDeviceMode(db, { isPad: false })).toEqual({ mode: 'shared', notice: false })

    const other = openNodeDriver()
    try {
      await runMigrations(other)
      const saved = await saveOnboarding(createRepos(other), input)
      await finishOnboarding(other, saved.currentMemberId, 'personal')
      expect(await loadDeviceMode(other, { isPad: true })).toEqual({ mode: 'personal', notice: false })
    } finally {
      other.close()
    }
  })

  it('Finish refuses a junk answer and writes nothing', async () => {
    const saved = await saveOnboarding(createRepos(db), input)
    await expect(finishOnboarding(db, saved.currentMemberId, 'wall' as never)).rejects.toThrow(/Choose where this device will live/)
    expect(await kvGet(db, KV_KEYS.onboardingComplete)).toBeNull()
  })

  it('a wizard skipped by restore or join (no answer) gets the default and the notice on first read', async () => {
    const saved = await saveOnboarding(createRepos(db), input)
    await finishOnboarding(db, saved.currentMemberId)
    expect(await loadDeviceMode(db, { isPad: true })).toEqual({ mode: 'shared', notice: true })
  })
})

describe('this device only', () => {
  it('is not in a backup, and a restore keeps this device\'s own answer', async () => {
    expect([...BACKUP_KV_KEYS]).not.toContain(KV_KEYS.deviceMode)
    expect([...BACKUP_KV_KEYS]).not.toContain(KV_KEYS.deviceModeNotice)

    await completeOnboarding(createRepos(db), db, input, 'shared')
    const backup = await exportJson(db, { appVersion: '1.0.0' })
    const kvKeys = (backup.tables.kv ?? []).map((r) => r.key)
    expect(kvKeys).not.toContain(KV_KEYS.deviceMode)

    const other = openNodeDriver()
    try {
      await runMigrations(other)
      await saveDeviceMode(other, 'personal')
      await importBackup(other, JSON.stringify(backup))
      expect(await kvGet(other, KV_KEYS.deviceMode)).toBe('personal')
    } finally {
      other.close()
    }
  })

  it('is never written to change_log (kv does not sync)', async () => {
    await kvSet(db, KV_KEYS.onboardingComplete, '1')
    await db.run('DELETE FROM change_log')
    await loadDeviceMode(db, { isPad: true })
    await saveDeviceMode(db, 'personal')
    expect(await db.all('SELECT * FROM change_log')).toEqual([])
  })
})
