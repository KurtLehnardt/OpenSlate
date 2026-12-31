/** The providers for a database that is given to them, and what is said of calendars that iOS does not give. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Driver } from '../db/driver'
import type { Repos } from '../db/repos/types'

const ios = vi.hoisted(() => ({ granted: true, calendars: [] as object[], fails: false }))
vi.mock('expo-calendar', () => ({
  getCalendarPermissionsAsync: async () => ({ status: ios.granted ? 'granted' : 'denied', granted: ios.granted, canAskAgain: false }),
  getCalendarsAsync: async () => {
    if (ios.fails) throw new Error('EventKit')
    return ios.calendars
  },
  getEventsAsync: async (ids: string[]) => ids.map((id) => ({ id: `e-${id}`, calendarId: id, title: 'Dentist', startDate: '2026-12-29T15:00:00Z', endDate: '2026-12-29T16:00:00Z', allDay: false })),
}))
vi.mock('expo-secure-store', () => ({}))
const { KV_KEYS } = await import('../db/kv')
const { createExternalProviders } = await import('./create-providers')
const { collectEvents, collectWithStatus, markIncomplete } = await import('./merge')

let selected: string[]
const db = { get: async (_sql: string, [key]: unknown[]) => (key === KV_KEYS.deviceCalendarSelected ? { value: JSON.stringify(selected) } : null) } as unknown as Driver
const make = (deviceMustAnswer?: boolean | 'if allowed') => createExternalProviders({ db: async () => db, repos: async () => ({}) as Repos }, { deviceMustAnswer }).device
const RANGE = { start: new Date('2026-12-29T05:00:00Z'), end: new Date('2026-12-30T05:00:00Z') }
const WORK = { id: 'ek-work', title: 'Work', color: '#336699', allowsModifications: true, source: { id: 's', name: 'iCloud', type: 'caldav' } }

beforeEach(() => {
  selected = ['ek-work']
  Object.assign(ios, { granted: true, calendars: [WORK], fails: false })
})

describe('the calendars of the device', () => {
  it('are read from the settings of the database', async () => {
    for (const strict of [true, false]) expect((await make(strict).list(RANGE)).map((e) => e.title)).toEqual(['Dentist'])
  })

  it.each<[string, () => void]>([
    ['no access', () => void (ios.granted = false)],
    ['no calendars', () => void (ios.calendars = [])],
    ['an error', () => void (ios.fails = true)],
  ])('%s: left out on the screens, an error for who has to say it', async (_name, change) => {
    change()
    expect(await make().list(RANGE)).toEqual([])
    await expect(make(true).list(RANGE)).rejects.toThrow()
  })

  it('for the widgets, only a denied access is silent', async () => {
    ios.calendars = []
    await expect(make('if allowed').list(RANGE)).rejects.toThrow()
    ios.granted = false
    expect(await make('if allowed').list(RANGE)).toEqual([])
  })

  it('that nobody chose, or that are gone, are not missed', async () => {
    ios.calendars = [{ ...WORK, id: 'ek-other' }]
    expect(await make(true).list(RANGE)).toEqual([])
    selected = []
    ios.granted = false
    expect(await make(true).list(RANGE)).toEqual([])
  })
})

describe('collectWithStatus', () => {
  const provider = (kind: 'device' | 'ics', list: () => Promise<never[]>) => ({ kind, list })
  const fine = provider('device', async () => [])

  it('says whether something is missing', async () => {
    expect(await collectWithStatus([fine], RANGE)).toEqual({ events: [], partial: false })
    expect(await collectWithStatus([fine, provider('ics', async () => markIncomplete([]) as never[])], RANGE)).toEqual({ events: [], partial: true })
    const onError = vi.fn()
    const broken = provider('ics', async () => { throw new Error('no') })
    expect(await collectWithStatus([fine, broken], RANGE, onError)).toEqual({ events: [], partial: true })
    expect(onError).toHaveBeenCalledWith('ics', expect.any(Error))
    expect(await collectEvents([broken], RANGE)).toEqual([])
  })
})
