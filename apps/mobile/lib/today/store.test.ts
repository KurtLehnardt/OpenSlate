/**
 * Where and when Today appears (docs/specs/today-screen.md 5.2, 5.3 and 6): settings of this device only, never synced,
 * never in a backup, kept by a restore and cleared by Erase all data.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'
import type { DeviceMode } from '../device-mode'
import { goesBackToToday, moreIsOnToday, owesTodayNotice, parseTodaySettings, showsToday, startsOnToday, type TodayDevice, type TodayDeviceSettings } from './settings'

vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => {}, getItemAsync: async () => null, setItemAsync: async () => {} }))

const { KV_KEYS, kvGet, kvSet } = await import('../db/kv')
const { BACKUP_KV_KEYS, eraseAll, exportJson, importBackup } = await import('../db/backup')
const { createRepos } = await import('../db/repos')
const { completeOnboarding } = await import('../onboarding/setup')
const { saveDeviceMode } = await import('../device-mode-store')
const { answerTodayNotice, loadTodayDevice, loadTodaySettings, readStartsOnToday, saveTodaySettings, skipTodayNotice, todayDeviceAtStart } = await import('./store')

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

  it('a change keeps the other choices', async () => {
    await saveTodaySettings(db, { start: false, goBack: false })
    await saveTodaySettings(db, { show: false })
    await saveTodaySettings(db, { show: true })
    expect(await loadTodaySettings(db)).toEqual({ show: true, start: false, goBack: false })
  })

  it('a broken value counts as not chosen', async () => {
    for (const raw of ['', 'yes', '{', 'null', 'true', '1', '[]', '{}', '{"show":"true"}', '{"show":1}', '{"show":null}']) {
      expect(parseTodaySettings(raw), raw).toEqual({})
    }
    expect(parseTodaySettings(null)).toEqual({})
    expect(parseTodaySettings('{"show":true,"later":{"x":1}}')).toEqual({ show: true })
    // Each field on its own: one that is broken does not take the others with it.
    expect(parseTodaySettings('{"show":1,"start":false,"goBack":"no"}')).toEqual({ start: false })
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

const device = (isPad: boolean, mode: DeviceMode, settings: TodayDeviceSettings = {}, noticeSeen = false): TodayDevice => ({ offered: true, isPad, mode, settings, noticeSeen })

describe('what each device gets (section 5.2)', () => {
  it.each([
    ['iPad, shared', device(true, 'shared'), true, true, false],
    ['iPad, personal', device(true, 'personal'), true, false, false],
    ['iPhone, shared', device(false, 'shared'), true, true, true],
    ['iPhone, personal', device(false, 'personal'), false, false, false],
  ])('%s, nothing chosen', (_, d, show, start, button) => expect([showsToday(d), startsOnToday(d), moreIsOnToday(d)]).toEqual([show, start, button]))

  it('More is a button on Today exactly on an iPhone that shows Today', () => {
    for (const mode of ['shared', 'personal'] as const) {
      for (const show of [true, false]) {
        expect(moreIsOnToday(device(false, mode, { show }))).toBe(show)
        expect(moreIsOnToday(device(true, mode, { show }))).toBe(false)
      }
    }
  })

  it('a personal iPhone that turned Today on still opens on the calendar, until that is chosen too', () => {
    expect(startsOnToday(device(false, 'personal', { show: true }))).toBe(false)
    expect(startsOnToday(device(false, 'personal', { show: true, start: true }))).toBe(true)
  })

  it('an explicit choice wins over the device mode', () => {
    for (const mode of ['shared', 'personal'] as const) {
      expect(startsOnToday(device(true, mode, { start: true }))).toBe(true)
      expect(startsOnToday(device(true, mode, { start: false }))).toBe(false)
      expect(showsToday(device(true, mode, { start: false }))).toBe(true)
    }
  })

  it('without its tab the app never opens on Today, whatever is stored', () => {
    for (const isPad of [true, false]) {
      expect(startsOnToday(device(isPad, 'shared', { show: false }))).toBe(false)
      expect(startsOnToday(device(isPad, 'shared', { show: false, start: true }))).toBe(false)
    }
    expect(startsOnToday(device(false, 'personal', { start: true }))).toBe(false)
  })

  it('goes back to Today on a shared iPad, unless somebody chose; on an iPhone only when it was chosen; never without the tab', () => {
    expect(goesBackToToday(device(true, 'shared'))).toBe(true)
    expect(goesBackToToday(device(true, 'personal'))).toBe(false)
    expect(goesBackToToday(device(true, 'personal', { goBack: true }))).toBe(true)
    expect(goesBackToToday(device(true, 'shared', { goBack: false }))).toBe(false)
    expect(goesBackToToday(device(true, 'shared', { show: false, goBack: true }))).toBe(false)
    expect(goesBackToToday(device(false, 'shared'))).toBe(false)
    expect(goesBackToToday(device(false, 'personal', { show: true }))).toBe(false)
    expect(goesBackToToday(device(false, 'personal', { show: true, goBack: true }))).toBe(true)
    // "Open the app on Today" is another question.
    expect(goesBackToToday(device(true, 'shared', { start: false }))).toBe(true)
  })

  it('the notice is owed only where Today became the start by itself, until it is answered', () => {
    expect(owesTodayNotice(device(true, 'shared'))).toBe(true)
    expect(owesTodayNotice(device(true, 'shared', { show: true }))).toBe(true)
    expect(owesTodayNotice(device(true, 'shared', {}, true))).toBe(false)
    expect(owesTodayNotice(device(true, 'personal'))).toBe(false)
    expect(owesTodayNotice(device(false, 'shared'))).toBe(true)
    expect(owesTodayNotice(device(false, 'personal'))).toBe(false)
    expect(owesTodayNotice(device(false, 'personal', { show: true }))).toBe(false)
    for (const chosen of [{ show: false }, { start: true }, { start: false }]) expect(owesTodayNotice(device(true, 'shared', chosen)), JSON.stringify(chosen)).toBe(false)
  })
})

describe('an install and its device mode', () => {
  const input = { householdName: 'Home', timezone: 'UTC', members: [{ name: 'Admin', color: '#4F46E5', role: 'admin' as const }] }
  const onIPad = () => loadTodayDevice(db, { isPad: true, os: 'ios' })

  it('an existing iPad from before the shared display setting is a shared display, at its first read, which writes nothing', async () => {
    await completeOnboarding(createRepos(db), db, input)
    const kv = await db.all('SELECT * FROM kv')
    expect(await onIPad()).toEqual(device(true, 'shared'))
    expect(await readStartsOnToday(db, { isPad: true, os: 'ios' })).toBe(true)
    expect(await db.all('SELECT * FROM kv')).toEqual(kv)
  })

  it('the start follows a mode that is changed later, and then a choice', async () => {
    await completeOnboarding(createRepos(db), db, input, 'personal')
    expect(startsOnToday(await onIPad())).toBe(false)
    await saveDeviceMode(db, 'shared')
    expect(startsOnToday(await onIPad())).toBe(true)
    await saveTodaySettings(db, { start: false })
    expect(startsOnToday(await onIPad())).toBe(false)
  })

  it('an iPhone reads everything in one statement, and gets the same as an iPad would from the same values', async () => {
    await completeOnboarding(createRepos(db), db, input)
    const onIPhone = () => loadTodayDevice(db, { isPad: false, os: 'ios' })
    // Never asked: an iPhone is a personal device.
    expect(await onIPhone()).toEqual(device(false, 'personal'))
    await saveDeviceMode(db, 'shared')
    await saveTodaySettings(db, { show: true, goBack: false })
    await skipTodayNotice(db)
    const all = vi.spyOn(db, 'all')
    const get = vi.spyOn(db, 'get')
    expect(await onIPhone()).toEqual(device(false, 'shared', { show: true, goBack: false }, true))
    expect([all.mock.calls.length, get.mock.calls.length]).toEqual([1, 0])
    expect(await onIPad()).toEqual({ ...(await onIPhone()), isPad: true })
    await kvSet(db, KV_KEYS.deviceMode, 'nonsense')
    await kvSet(db, KV_KEYS.todayDevice, '{broken')
    expect(await onIPhone()).toEqual(device(false, 'personal', {}, true))
  })

  it('an Android device reads nothing and never has Today, whatever is stored: five tabs with More, and the calendar', async () => {
    await completeOnboarding(createRepos(db), db, input, 'shared')
    await saveTodaySettings(db, { show: true, start: true, goBack: true })
    const untouched = new Proxy({} as typeof db, { get: (_, name) => { throw new Error(`read: ${String(name)}`) } })
    const android = await loadTodayDevice(untouched, { isPad: false, os: 'android' })
    expect([showsToday, moreIsOnToday, startsOnToday, goesBackToToday, owesTodayNotice].map((f) => f(android))).toEqual([false, false, false, false, false])
    expect(await readStartsOnToday(untouched, { isPad: false, os: 'android' })).toBe(false)
    for (const mode of ['shared', 'personal'] as const) expect(showsToday({ ...device(false, mode, { show: true }), offered: false })).toBe(false)
  })

  it('"Open on Calendar" is one write of the answer and the choice; "Keep Today" chooses nothing', async () => {
    await completeOnboarding(createRepos(db), db, input, 'shared')
    await saveTodaySettings(db, { show: true })
    await answerTodayNotice(db, 'today')
    expect(await onIPad()).toEqual(device(true, 'shared', { show: true }, true))
    await answerTodayNotice(db, 'calendar')
    expect(await onIPad()).toEqual(device(true, 'shared', { show: true, start: false, goBack: false }, true))
    expect(await db.all('SELECT * FROM change_log WHERE table_name = ?', ['kv'])).toEqual([])
  })

  it('an install that is being set up owes no notice; the answer is not in a backup, and a restore keeps it', async () => {
    await skipTodayNotice(db)
    await completeOnboarding(createRepos(db), db, input, 'shared')
    expect(owesTodayNotice(await onIPad())).toBe(false)
    expect([...BACKUP_KV_KEYS]).not.toContain(KV_KEYS.todayNotice)
    await saveTodaySettings(db, { start: false })
    await importBackup(db, JSON.stringify(await exportJson(db, { appVersion: '1.0.0' })))
    expect(await onIPad()).toMatchObject({ settings: { start: false }, noticeSeen: true })
  })

  it('settings that cannot be read open the calendar and stop nothing', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const fails = async () => Promise.reject(new Error('disk'))
    const broken = { get: fails, all: fails } as unknown as typeof db
    for (const isPad of [true, false]) {
      expect(await todayDeviceAtStart(broken, { isPad, os: 'ios' })).toBeNull()
      expect(await readStartsOnToday(broken, { isPad, os: 'ios' })).toBe(false)
    }
    error.mockRestore()
  })
})
