/** The calendar display settings in kv: saved, read back, and carried by a backup to another device. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from './db/migrations'
import { openNodeDriver } from './db/testing/node-driver'
import { createRepos } from './db/repos'
import { completeOnboarding } from './onboarding/setup'
import { DEFAULT_CALENDAR_DISPLAY, type CalendarDisplay } from './calendar-display'

// kv.ts imports expo-secure-store (native); these settings never touch it.
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => {},
  getItemAsync: async () => null,
}))

const { KV_KEYS, kvGet, kvSet } = await import('./db/kv')
const { exportJson, importBackup } = await import('./db/backup')
const { loadCalendarDisplay, saveCalendarDisplay } = await import('./calendar-display-store')

const input = { householdName: 'Home', timezone: 'America/New_York', members: [{ name: 'Robin', color: '#4F46E5', role: 'admin' as const }] }
const chosen: CalendarDisplay = { weekStart: 1, dimPast: true, shadeWeekends: true }

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await completeOnboarding(createRepos(db), db, input)
})
afterEach(() => db.close())

describe('calendar display (kv)', () => {
  it('is all off, with no week start chosen, until something is saved', async () => {
    expect(await loadCalendarDisplay(db)).toEqual(DEFAULT_CALENDAR_DISPLAY)
  })

  it('saves and loads it back', async () => {
    await saveCalendarDisplay(db, chosen)
    expect(await loadCalendarDisplay(db)).toEqual(chosen)
    await saveCalendarDisplay(db, { ...chosen, weekStart: null, dimPast: false })
    expect(await loadCalendarDisplay(db)).toEqual({ weekStart: null, dimPast: false, shadeWeekends: true })
  })

  it('a junk stored value reads as the default, and junk is never stored', async () => {
    await kvSet(db, KV_KEYS.calendarDisplay, 'banana')
    expect(await loadCalendarDisplay(db)).toEqual(DEFAULT_CALENDAR_DISPLAY)
    await saveCalendarDisplay(db, { weekStart: 3, dimPast: 'yes', shadeWeekends: true, extra: 1 } as never)
    expect(await kvGet(db, KV_KEYS.calendarDisplay)).toBe('{"weekStart":null,"dimPast":false,"shadeWeekends":true}')
  })

  it('travels with a backup: a restore on another device brings the choice', async () => {
    await saveCalendarDisplay(db, chosen)
    const backup = await exportJson(db)
    const other = openNodeDriver()
    try {
      await runMigrations(other)
      await saveCalendarDisplay(other, { weekStart: 6, dimPast: false, shadeWeekends: false })
      await importBackup(other, backup)
      expect(await loadCalendarDisplay(other)).toEqual(chosen)
    } finally {
      other.close()
    }
  })

  it('a restore of a backup without the choice goes back to the default', async () => {
    const before = await exportJson(db)
    await saveCalendarDisplay(db, chosen)
    await importBackup(db, before)
    expect(await loadCalendarDisplay(db)).toEqual(DEFAULT_CALENDAR_DISPLAY)
  })
})
