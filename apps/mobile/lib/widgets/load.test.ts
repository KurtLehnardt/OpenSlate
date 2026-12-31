/** What the writer reads, over the real database code (docs/specs/widgets.md, sections 3 and 4.4). The household is invented. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { KV_KEYS, kvSet } from '../db/kv'
import { createRepos } from '../db/repos'
import type { Repos } from '../db/repos/types'
import { openNodeDriver } from '../db/testing/node-driver'
import { buildSnapshot } from './snapshot'

const ios = vi.hoisted(() => ({ granted: true, calendars: [] as object[], events: [] as object[], db: null as unknown, repos: null as unknown, broken: '' }))
vi.mock('expo-calendar', () => ({
  getCalendarPermissionsAsync: async () => ({ status: ios.granted ? 'granted' : 'denied', granted: ios.granted, canAskAgain: false }),
  getCalendarsAsync: async () => ios.calendars,
  getEventsAsync: async () => ios.events,
}))
vi.mock('expo-secure-store', () => ({}))
vi.mock('../db/client', () => ({ getDb: async () => ios.db, getRepos: async () => ios.repos }))
// One event that the calendar code cannot read. Which one is said by the test.
vi.mock('../calendar-events', async (original) => {
  const real = await original<typeof import('../calendar-events')>()
  return {
    ...real,
    calendarEvents: (...args: Parameters<typeof real.calendarEvents>) => {
      if (ios.broken && [...args[0], ...args[1]].some((e) => e.title === ios.broken)) throw new Error('broken')
      return real.calendarEvents(...args)
    },
  }
})
const { loadSnapshotInput, settingsChanged, withoutBroken } = await import('./load')

const NOW = Date.parse('2027-05-13T19:40:00Z') // 3:40 PM at home
const WORK = { id: 'ek-work', title: 'Work', color: '#336699', allowsModifications: true, source: { id: 's', name: 'iCloud', type: 'caldav' } }
const DENTIST = { id: 'e-1', calendarId: 'ek-work', title: 'Dentist', startDate: '2027-05-13T20:00:00Z', endDate: '2027-05-13T20:30:00Z', allDay: false }

let db: ReturnType<typeof openNodeDriver>
const load = async () => (await loadSnapshotInput(NOW, { offScreen: true }))!
const titles = async () => (await load()).events.map((e) => e.title).sort()

beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  db = openNodeDriver()
  await runMigrations(db)
  Object.assign(ios, { granted: true, calendars: [WORK], events: [DENTIST], broken: '', db, repos: createRepos(db) })
  await db.exec("INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'America/New_York')")
  await db.exec("INSERT INTO members (id, household_id, name, role, color) VALUES ('m1', 'h1', 'Mia', 'admin', '#EC4899')")
  await db.exec("INSERT INTO events (id, household_id, title, start_time, end_time) VALUES ('e1', 'h1', 'Football', '2027-05-13T16:30:00', '2027-05-13T17:30:00')")
  await db.exec("INSERT INTO events (id, household_id, title, start_time, end_time) VALUES ('e2', 'h1', 'Next month', '2027-06-20T16:30:00', '2027-06-20T17:30:00')")
  await kvSet(db, KV_KEYS.deviceCalendarSelected, JSON.stringify(['ek-work']))
})
afterEach(() => {
  db.close()
  vi.restoreAllMocks()
})

describe('what the file is made from', () => {
  it('our own events and those of the device, for the days of the file', async () => {
    const input = await load()
    expect(input.events.map((e) => e.title).sort()).toEqual(['Dentist', 'Football'])
    expect(input).toMatchObject({ now: NOW, timezone: 'America/New_York', partial: false })
    expect(input.members.map((m) => m.name)).toEqual(['Mia'])
    const { events, states } = buildSnapshot(input).snapshot
    expect(events[states[0].card.event!]).toMatchObject({ title: 'Dentist', time: '4:00 to 4:30 PM' })
  })

  it('nothing without a household', async () => {
    await db.exec('DELETE FROM events')
    await db.exec('DELETE FROM members')
    await db.exec('DELETE FROM households')
    expect(await loadSnapshotInput(NOW, { offScreen: false })).toBeNull()
  })

  it('no meal of a category that the family has hidden, as on the calendar', async () => {
    const repos = ios.repos as Repos
    await repos.meals.upsertSlot({ id: 'meal1', household_id: 'h1', date: '2027-05-13', meal_type: 'dinner', title: 'Tacos' } as never)
    await repos.events.upsertForMeal('meal1')
    expect((await titles()).filter((title) => title.includes('Tacos'))).toHaveLength(1)
    await repos.households.patchSettings({ meal_plan: { categories: { dinner: { hidden: true } } } })
    expect(await titles()).toEqual(['Dentist', 'Football'])
  })

  it('times in the format that is set', async () => {
    expect((await load()).format('16:30')).toBe('4:30 PM')
    await kvSet(db, KV_KEYS.timeFormat, '24h')
    expect((await load()).format('16:30')).toBe('16:30')
  })
})

describe('an external calendar', () => {
  it('that iOS does not hand out makes the file partial, and our own events are there', async () => {
    ios.calendars = []
    expect(await load()).toMatchObject({ partial: true })
    expect(await titles()).toEqual(['Football'])
  })

  it('that the app may not read, or that nobody chose, is left out in silence, as on Today', async () => {
    ios.granted = false
    expect(await load()).toMatchObject({ partial: false })
    ios.granted = true
    ios.calendars = []
    await kvSet(db, KV_KEYS.deviceCalendarSelected, '[]')
    expect(await load()).toMatchObject({ partial: false })
  })
})

describe('one bad event', () => {
  it.each([
    ['Football', ['Dentist']],
    ['Dentist', ['Football']],
  ])('%s is left out, the others stay, and the file says that something is missing', async (broken, left) => {
    ios.broken = broken
    expect(await titles()).toEqual(left)
    expect((await load()).partial).toBe(true)
  })

  it('costs nothing when there is none', () => {
    const make = vi.fn((some: number[]) => some)
    expect(withoutBroken([1, 2, 3], make)).toEqual({ made: [1, 2, 3], lost: false })
    expect(make).toHaveBeenCalledOnce()
  })
})

describe('the settings', () => {
  it('only those that the file depends on count as a change', async () => {
    await load()
    expect(await settingsChanged()).toBe(false)
    await kvSet(db, KV_KEYS.keepScreenOn, '1')
    expect(await settingsChanged()).toBe(false)
    for (const key of [KV_KEYS.timeFormat, KV_KEYS.themeMode, KV_KEYS.deviceCalendarSelected, KV_KEYS.deviceCalendarMembers, KV_KEYS.commandsApplied]) {
      await kvSet(db, key, '["x"]')
      expect(await settingsChanged(), key).toBe(true)
      await load()
      expect(await settingsChanged(), key).toBe(false)
    }
  })
})
