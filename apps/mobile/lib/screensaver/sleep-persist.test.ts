import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => {},
  getItemAsync: async () => null,
}))

const { KV_KEYS, kvGet, kvSet } = await import('../db/kv')
const { BACKUP_KV_KEYS } = await import('../db/backup')
const { createHouseholdsRepo } = await import('../db/repos/households')
const { loadSleepSettings, patchSleepSettings } = await import('./sleep-persist')
const { SLEEP_DEFAULTS } = await import('./sleep-window')

describe('sleep mode settings (households columns + kv extras)', () => {
  let db: ReturnType<typeof openNodeDriver>
  const households = () => createHouseholdsRepo(db)
  const changeLogFor = async () => (await db.all<{ op: string }>("SELECT op FROM change_log WHERE table_name = 'households'")).map((r) => r.op)

  beforeEach(async () => {
    db = openNodeDriver()
    await runMigrations(db)
    await households().create({ name: 'Home', timezone: 'UTC' })
    await db.run('DELETE FROM change_log')
  })
  afterEach(() => db.close())

  it('starts off, with the default times', async () => {
    const s = await loadSleepSettings(db)
    expect(s).toEqual(SLEEP_DEFAULTS)
    expect(s.enabled).toBe(false)
  })

  it('turning it on writes the household columns, through the repository (change_log sees it)', async () => {
    const saved = await patchSleepSettings(db, { enabled: true, bedtime: '22:30' })
    expect(saved).toMatchObject({ enabled: true, bedtime: '22:30', wakeTime: '06:00' })
    const h = (await households().get())!
    expect([h.sleep_start, h.sleep_end]).toEqual(['22:30', '06:00'])
    expect(await changeLogFor()).toEqual(['U'])
    expect(await loadSleepSettings(db)).toEqual(saved)
  })

  it('remembers the times in kv (in backups), next to the weekdays and the clock', async () => {
    await patchSleepSettings(db, { enabled: true, bedtime: '22:30', days: [1, 2] })
    const stored = JSON.parse((await kvGet(db, KV_KEYS.sleepSettings))!)
    expect(stored).toEqual({ days: [1, 2], showClock: true, bedtime: '22:30', wakeTime: '06:00' })
  })

  it('switching it off and on again starts from the times it had', async () => {
    await patchSleepSettings(db, { enabled: true, bedtime: '22:30', wakeTime: '07:15' })
    const off = await patchSleepSettings(db, { enabled: false })
    expect(off).toMatchObject({ enabled: false, bedtime: '22:30', wakeTime: '07:15' })
    expect(await loadSleepSettings(db)).toMatchObject({ enabled: false, bedtime: '22:30', wakeTime: '07:15' })
    const on = await patchSleepSettings(db, { enabled: true })
    expect(on).toMatchObject({ enabled: true, bedtime: '22:30', wakeTime: '07:15' })
    const h = (await households().get())!
    expect([h.sleep_start, h.sleep_end]).toEqual(['22:30', '07:15'])
  })

  it('remembers the times of columns that were set elsewhere (a restore) when it is switched off', async () => {
    await households().update({ sleep_start: '20:15', sleep_end: '05:45' })
    await patchSleepSettings(db, { enabled: false })
    expect(await loadSleepSettings(db)).toMatchObject({ enabled: false, bedtime: '20:15', wakeTime: '05:45' })
  })

  it('a time chosen while off is what switching on writes, and writes nothing to the household until then', async () => {
    await patchSleepSettings(db, { bedtime: '23:00' })
    const h = (await households().get())!
    expect([h.sleep_start, h.sleep_end]).toEqual([null, null])
    expect(await changeLogFor()).toEqual([])
    await patchSleepSettings(db, { enabled: true })
    expect(await loadSleepSettings(db)).toMatchObject({ enabled: true, bedtime: '23:00', wakeTime: '06:00' })
  })

  it('turning it off clears both columns', async () => {
    await patchSleepSettings(db, { enabled: true })
    await patchSleepSettings(db, { enabled: false })
    const h = (await households().get())!
    expect([h.sleep_start, h.sleep_end]).toEqual([null, null])
    expect((await loadSleepSettings(db)).enabled).toBe(false)
  })

  it('reads columns written elsewhere (a restore, another screen)', async () => {
    await households().update({ sleep_start: '20:15', sleep_end: '05:45' })
    expect(await loadSleepSettings(db)).toMatchObject({ enabled: true, bedtime: '20:15', wakeTime: '05:45' })
  })

  it('a function patch sees the stored settings, so two quick chip taps both land', async () => {
    await patchSleepSettings(db, { enabled: true })
    await Promise.all([
      patchSleepSettings(db, (cur) => ({ bedtime: cur.bedtime === '21:00' ? '22:00' : '99:99' })),
      patchSleepSettings(db, (cur) => ({ days: cur.days.filter((d) => d !== 0) })),
      patchSleepSettings(db, (cur) => ({ wakeTime: cur.wakeTime === '06:00' ? '07:00' : '99:99' })),
    ])
    expect(await loadSleepSettings(db)).toMatchObject({ bedtime: '22:00', wakeTime: '07:00', days: [1, 2, 3, 4, 5, 6] })
  })

  it('writes nothing when nothing changes (no change_log noise)', async () => {
    await patchSleepSettings(db, { enabled: false })
    await patchSleepSettings(db, { bedtime: '23:00' })
    await patchSleepSettings(db, { bedtime: '23:00' })
    expect(await changeLogFor()).toEqual([])
  })

  it('never stores a bad patch', async () => {
    await patchSleepSettings(db, { enabled: true })
    const saved = await patchSleepSettings(db, { bedtime: 'late' as string, days: [] })
    expect(saved.bedtime).toBe('21:00')
    expect(saved.days).toEqual([0, 1, 2, 3, 4, 5, 6])
  })

  it('reads a corrupt extras value as the defaults', async () => {
    await kvSet(db, KV_KEYS.sleepSettings, '{broken')
    expect(await loadSleepSettings(db)).toEqual(SLEEP_DEFAULTS)
  })

  it('without a household there is nothing to hold the times: off, and no change', async () => {
    await db.run('DELETE FROM households')
    expect(await loadSleepSettings(db)).toEqual(SLEEP_DEFAULTS)
    expect((await patchSleepSettings(db, { enabled: true })).enabled).toBe(false)
  })

  it('the extras go in backups (the times travel as household columns)', () => {
    expect(BACKUP_KV_KEYS as readonly string[]).toContain(KV_KEYS.sleepSettings)
  })
})
