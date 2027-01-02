/**
 * The days an event covers (#616), on devices in other zones than the household's. The zone of the process stands for
 * the device's.
 */
import type { Event as NativeEvent } from 'expo-calendar'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toHouseholdTime } from '@skylite/shared'
import { eventsOnDay } from './calendar-layout'
import { eventDays, isOnDay } from './event-days'
import { parseWallClock, refreshDeviceTimeZone, toWallClock } from './wallclock'

vi.mock('expo-calendar', () => ({}))
const { mapDeviceEvent } = await import('./external-calendar/device/map-event')
const { externalToCalendarEvent } = await import('./external-calendar/to-calendar-event')

const processZone = process.env.TZ
/** The device is set to `zone`, and the app has come back to the front since. */
function deviceIn(zone: string): void {
  process.env.TZ = zone
  refreshDeviceTimeZone()
}
afterEach(() => {
  if (processZone === undefined) delete process.env.TZ
  else process.env.TZ = processZone
  refreshDeviceTimeZone()
})

const PAIRS: [name: string, device: string, household: string][] = [
  ['30 minutes ahead', 'Asia/Karachi', 'Asia/Kolkata'],
  ['30 minutes behind', 'Asia/Kolkata', 'Asia/Karachi'],
  ['2 hours ahead', 'America/Denver', 'America/New_York'],
  ['2 hours behind', 'America/New_York', 'America/Denver'],
  ['a day ahead, over the date line', 'Pacific/Honolulu', 'Pacific/Kiritimati'],
  ['a day behind, over the date line', 'Pacific/Kiritimati', 'Pacific/Honolulu'],
]

const EVENTS: [name: string, event: { start_time: string; end_time?: string; all_day?: boolean }, first: string, last: string][] = [
  ['23:00 to midnight', { start_time: '2027-01-15T23:00:00', end_time: '2027-01-16T00:00:00' }, '2027-01-15', '2027-01-15'],
  ['to the midnight of the new year', { start_time: '2026-12-31T20:00:00', end_time: '2027-01-01T00:00:00' }, '2026-12-31', '2026-12-31'],
  ['from midnight to midnight', { start_time: '2027-01-15T00:00:00', end_time: '2027-01-16T00:00:00' }, '2027-01-15', '2027-01-15'],
  ['two days and a midnight', { start_time: '2027-01-29T18:00:00', end_time: '2027-02-01T00:00:00' }, '2027-01-29', '2027-01-31'],
  ['a second past midnight', { start_time: '2027-01-15T23:00:00', end_time: '2027-01-16T00:00:01' }, '2027-01-15', '2027-01-16'],
  ['no longer than the midnight it starts at', { start_time: '2027-01-15T00:00:00', end_time: '2027-01-15T00:00:00' }, '2027-01-15', '2027-01-15'],
  ['to the midnight that New York and Denver go to summer time after', { start_time: '2027-03-13T22:00:00', end_time: '2027-03-14T00:00:00' }, '2027-03-13', '2027-03-13'],
  ['all of the day of 23 hours', { start_time: '2027-03-14T00:00:00', end_time: '2027-03-15T00:00:00' }, '2027-03-14', '2027-03-14'],
  ['all of the day of 25 hours', { start_time: '2027-11-07T00:00:00', end_time: '2027-11-08T00:00:00' }, '2027-11-07', '2027-11-07'],
  ['all day, with an end at 00:00 of its last day', { start_time: '2027-01-13T00:00:00', end_time: '2027-01-14T00:00:00', all_day: true }, '2027-01-13', '2027-01-14'],
  ['an all-day event of one day', { start_time: '2027-01-13T00:00:00', end_time: '2027-01-13T23:59:59' }, '2027-01-13', '2027-01-13'],
  ['an all-day event of three days', { start_time: '2027-01-30T00:00:00', end_time: '2027-02-01T23:59:59' }, '2027-01-30', '2027-02-01'],
  ['22:30', { start_time: '2027-01-20T22:30:00', end_time: '2027-01-20T23:45:00' }, '2027-01-20', '2027-01-20'],
  ['00:30', { start_time: '2027-01-27T00:30:00', end_time: '2027-01-27T01:00:00' }, '2027-01-27', '2027-01-27'],
  ['over midnight', { start_time: '2026-12-31T23:00:00', end_time: '2027-01-01T01:00:00' }, '2026-12-31', '2027-01-01'],
  ['without an end', { start_time: '2027-01-20T23:50:00' }, '2027-01-20', '2027-01-20'],
  ['the night New York and Denver go to summer time', { start_time: '2027-03-14T02:30:00', end_time: '2027-03-14T03:30:00' }, '2027-03-14', '2027-03-14'],
  ['all day on that day', { start_time: '2027-03-14T00:00:00', end_time: '2027-03-14T23:59:59' }, '2027-03-14', '2027-03-14'],
  ['the night they go back', { start_time: '2027-11-07T01:30:00', end_time: '2027-11-07T23:30:00' }, '2027-11-07', '2027-11-07'],
]

describe.each(PAIRS)('the household is %s', (_name, device, household) => {
  it.each(EVENTS)('%s', (_event, event, first, last) => {
    deviceIn(device)
    expect(eventDays(event, household)).toEqual({ first, last })
  })

  it('a timed event of a device calendar is on the household’s day of that instant', () => {
    deviceIn(device)
    for (let hour = 0; hour < 48; hour++) {
      const at = new Date(Date.UTC(2027, 0, 13, hour, 15))
      const event = fromDevice({ startDate: at.toISOString(), endDate: new Date(at.getTime() + 60_000).toISOString() }, household)
      const day = toWallClock(at, household).slice(0, 10)
      expect(eventDays(event, household)).toEqual({ first: day, last: day })
    }
  })

  it('an all-day event of a device calendar keeps its dates', () => {
    deviceIn(device)
    // EventKit gives the device's midnights, and the end as the last second of the last day or as the midnight after it.
    for (const end of [new Date(2027, 0, 14, 23, 59, 59), new Date(2027, 0, 15)]) {
      const event = fromDevice({ allDay: true, startDate: new Date(2027, 0, 13).toISOString(), endDate: end.toISOString() }, household)
      expect(eventDays(event, household)).toEqual({ first: '2027-01-13', last: '2027-01-14' })
    }
  })

  it('a timed event of a device calendar that ends at the household’s midnight is on one day', () => {
    deviceIn(device)
    const midnight = parseWallClock('2027-01-16T00:00:00', household).getTime()
    const ending = (at: number) => eventDays(fromDevice({ startDate: new Date(midnight - 3_600_000).toISOString(), endDate: new Date(at).toISOString() }, household), household)
    expect(ending(midnight)).toEqual({ first: '2027-01-15', last: '2027-01-15' })
    expect(ending(midnight + 60_000)).toEqual({ first: '2027-01-15', last: '2027-01-16' })
  })
})

function fromDevice(over: { startDate: string; endDate: string; allDay?: boolean }, household: string) {
  const raw = { id: 'ek', calendarId: 'c', title: 'Dentist', allDay: false, ...over } as NativeEvent
  const calendar = { id: 'c', title: 'Work', color: '#336699', allowsModifications: true } as Parameters<typeof mapDeviceEvent>[1]
  return externalToCalendarEvent(mapDeviceEvent(raw, calendar, [])!, { tz: household, members: [] })
}

describe('what is read', () => {
  it('a clock change at midnight itself: the day has no 00:00 (Havana)', () => {
    for (const device of ['America/Havana', 'UTC']) {
      deviceIn(device)
      const event = { start_time: '2027-03-14T00:00:00', end_time: '2027-03-14T23:59:59' }
      expect(eventDays(event, 'America/Havana')).toEqual({ first: '2027-03-14', last: '2027-03-14' })
    }
  })

  it('an end before the start, or one that cannot be read, leaves the start day; no start, no days', () => {
    const start_time = '2027-01-13T09:00:00'
    for (const end_time of ['2027-01-12T09:00:00', 'nope', '']) expect(eventDays({ start_time, end_time })).toEqual({ first: '2027-01-13', last: '2027-01-13' })
    expect(eventDays({ start_time: 'nope' })).toBeNull()
  })

  it('a string that is an instant goes to the household’s day', () => {
    deviceIn('UTC')
    expect(eventDays({ start_time: '2027-01-13T03:30:00Z' }, 'America/New_York')).toEqual({ first: '2027-01-12', last: '2027-01-12' })
    expect(eventDays({ start_time: '2027-01-13T23:30:00+00:00' }, 'Asia/Tokyo')).toEqual({ first: '2027-01-14', last: '2027-01-14' })
    // 23:00 to midnight in New York.
    expect(eventDays({ start_time: '2027-01-14T04:00:00Z', end_time: '2027-01-14T05:00:00Z' }, 'America/New_York')).toEqual({ first: '2027-01-13', last: '2027-01-13' })
  })

  it('both ends of the days are included', () => {
    const days = { first: '2027-01-31', last: '2027-02-02' }
    expect(['2027-01-30', '2027-01-31', '2027-02-01', '2027-02-02', '2027-02-03'].map((d) => isOnDay(days, d))).toEqual([false, true, true, true, false])
  })
})

it('the device changes its zone while the app is open: the same events stay on their days', () => {
  const days = () => EVENTS.map(([, event]) => eventDays(event, 'America/New_York'))
  deviceIn('America/New_York')
  const before = days()
  for (const zone of ['America/Denver', 'Asia/Tokyo', 'Pacific/Honolulu']) {
    deviceIn(zone)
    expect(days()).toEqual(before)
  }
})

// --- nothing changes where the two zones are the same -------------------------------------------------------------

/**
 * eventsOnDay as it was before #616, which read the strings as instants of the device, with one change since (#622): an
 * end at midnight no longer counts the day that begins then.
 */
function onDayBefore(event: { start_time: string; end_time?: string }, day: Date, zone: string): boolean {
  const read = (iso: string) => toHouseholdTime(new Date(iso), zone)
  const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate())
  const dayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59)
  const start = read(event.start_time)
  let end = event.end_time ? read(event.end_time) : start
  if (end > start && event.end_time?.endsWith('T00:00:00')) end = new Date(end.getTime() - 1000)
  if (end < start) end = start
  return start <= dayEnd && end >= dayStart
}

const SAME = ['UTC', 'America/New_York', 'America/St_Johns', 'America/Havana', 'America/Santiago', 'Europe/Berlin', 'Asia/Kolkata', 'Pacific/Auckland', 'Pacific/Kiritimati']

it.each(SAME)('device and household both in %s: each day lists what it did before', (zone) => {
  deviceIn(zone)
  let seed = 616
  const rand = (n: number) => (seed = (seed * 48271) % 2147483647) % n
  const wall = (ms: number) => new Date(ms).toISOString().slice(0, 19)
  // Every quarter of an hour, so that the clock changes of the year are met.
  const events = Array.from({ length: 1500 }, () => {
    const start = Date.UTC(2027, 0, 1) + rand(365 * 96) * 900_000
    const midnight = start - (start % 86_400_000)
    if (rand(4) === 0) return { start_time: wall(midnight), end_time: wall(midnight + (1 + rand(5)) * 86_400_000 - 1000) }
    return { start_time: wall(start), end_time: rand(6) === 0 ? undefined : wall(start + (rand(250) - 10) * 900_000) }
  })
  let listed = 0
  for (const event of events) {
    const [y, m, d] = event.start_time.slice(0, 10).split('-').map(Number)
    for (let i = -2; i <= 6; i++) {
      const day = new Date(y, m - 1, d + i)
      const now = eventsOnDay([event], day, zone).length === 1
      expect(now, `${event.start_time} to ${event.end_time} on ${day.toDateString()}`).toBe(onDayBefore(event, day, zone))
      if (now) listed++
    }
  }
  expect(listed).toBeGreaterThan(events.length)
})
