import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => {},
  getItemAsync: async () => null,
}))

const { KV_KEYS, kvGet, kvSet } = await import('../db/kv')
const { BACKUP_KV_KEYS } = await import('../db/backup')
const { loadSleepSettings, patchSleepSettings } = await import('./sleep-persist')
const { SLEEP_DEFAULTS } = await import('./sleep-window')

describe('sleep mode settings (kv)', () => {
  let db: ReturnType<typeof openNodeDriver>
  beforeEach(async () => {
    db = openNodeDriver()
    await runMigrations(db)
  })
  afterEach(() => db.close())

  it('starts with the defaults (off)', async () => {
    const s = await loadSleepSettings(db)
    expect(s).toEqual(SLEEP_DEFAULTS)
    expect(s.enabled).toBe(false)
  })

  it('saves a patch and loads it back', async () => {
    const saved = await patchSleepSettings(db, { enabled: true, bedtime: '22:30', days: [5, 6] })
    expect(saved).toEqual({ ...SLEEP_DEFAULTS, enabled: true, bedtime: '22:30', days: [5, 6] })
    expect(await loadSleepSettings(db)).toEqual(saved)
  })

  it('keeps two quick patches', async () => {
    await Promise.all([patchSleepSettings(db, { enabled: true }), patchSleepSettings(db, { wakeTime: '07:00' })])
    expect(await loadSleepSettings(db)).toMatchObject({ enabled: true, wakeTime: '07:00' })
  })

  it('never stores a bad patch', async () => {
    const saved = await patchSleepSettings(db, { bedtime: 'late' as string, days: [] })
    expect(saved.bedtime).toBe(SLEEP_DEFAULTS.bedtime)
    expect(saved.days).toEqual([0, 1, 2, 3, 4, 5, 6])
  })

  it('reads a corrupt stored value as the defaults', async () => {
    await kvSet(db, KV_KEYS.sleepSettings, '{broken')
    expect(await loadSleepSettings(db)).toEqual(SLEEP_DEFAULTS)
  })

  it('is a device preference: not in backups', () => {
    expect(BACKUP_KV_KEYS as readonly string[]).not.toContain(KV_KEYS.sleepSettings)
    expect(kvGet).toBeTypeOf('function')
  })
})
