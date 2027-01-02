/** The schedule's rows (#622). The zone of the process stands for the device's. */
import { afterEach, describe, expect, it } from 'vitest'
import { formatHHmm, formatTimeRange } from './dates'
import { addDaysTo, type DatedEvent } from './event-days'
import { dayRows, rowTimes, scheduleRows } from './schedule-rows'
import { perfBudget, timeBest } from './testing/perf-budget'
import { refreshDeviceTimeZone } from './wallclock'

const processZone = process.env.TZ
function deviceIn(zone: string): void {
  process.env.TZ = zone
  refreshDeviceTimeZone()
}
afterEach(() => {
  if (processZone === undefined) delete process.env.TZ
  else process.env.TZ = processZone
  refreshDeviceTimeZone()
})

const daysFrom = (first: string, n: number) => Array.from({ length: n }, (_, i) => addDaysTo(first, i))
const format = { formatHHmm: (v: string) => formatHHmm(v, '12h'), formatTimeRange: (a: Date, b: Date | null) => formatTimeRange(a, b, '12h') }
const timed = (id: string, start: string, end?: string) => ({ id, title: id, start_time: `${start}:00`, end_time: end && `${end}:00`, all_day: false })
const wholeDays = (id: string, first: string, last = first) => ({ id, title: id, start_time: `${first}T00:00:00`, end_time: `${last}T23:59:59`, all_day: true })

describe('the rows', () => {
  const DAYS = daysFrom('2027-01-10', 5)
  const ids = (events: Parameters<typeof scheduleRows>[0]) => scheduleRows(events, DAYS).map((rows) => rows.map((r) => r.event?.id ?? null))

  it('within a day: what takes all of it first, then by time, whatever order the events come in', () => {
    const own = [timed('swim', '2027-01-12T17:00', '2027-01-12T18:00'), timed('camp', '2027-01-11T18:00', '2027-01-13T11:00')]
    const others = [timed('assembly', '2027-01-12T08:00', '2027-01-12T09:00'), timed('bell', '2027-01-12T08:00', '2027-01-12T08:15'), wholeDays('holiday', '2027-01-12'), timed('breakfast', '2027-01-13T07:00', '2027-01-13T08:00')]
    const sorted = [[null], ['camp'], ['camp', 'holiday', 'bell', 'assembly', 'swim'], ['camp', 'breakfast'], [null]]
    for (const events of [[...own, ...others], [...others, ...own], [...own, ...others].reverse()]) expect(ids(events)).toEqual(sorted)
    // The pane beside the month lists a day in the same order.
    const day = [own[0], own[1], ...others.slice(0, 3)]
    expect(dayRows(DAYS[2], day).map((r) => r.event?.id)).toEqual(sorted[2])
  })

  it('an event is listed on each of its days', () => {
    const events = [wholeDays('trip', '2027-01-11', '2027-01-13'), timed('gym', '2027-01-12T09:00', '2027-01-12T10:00'), timed('party', '2027-01-12T22:00', '2027-01-13T01:00')]
    expect(ids(events)).toEqual([[null], ['trip'], ['trip', 'gym', 'party'], ['trip', 'party'], [null]])
  })

  it('one that began before the first day, or goes on after the last, is listed on the days shown', () => {
    expect(ids([wholeDays('before', '2026-12-01', '2027-01-11')])).toEqual([['before'], ['before'], [null], [null], [null]])
    expect(ids([wholeDays('after', '2027-01-13', '2027-02-20')])).toEqual([[null], [null], [null], ['after'], ['after']])
    expect(ids([wholeDays('both', '2026-12-01', '2027-02-20')])).toEqual(Array(5).fill(['both']))
    expect(ids([wholeDays('over', '2027-01-08', '2027-01-09'), wholeDays('not yet', '2027-01-15'), timed('unread', 'nope')])).toEqual(Array(5).fill([null]))
    // Until the midnight that begins the first day shown.
    expect(ids([timed('film', '2027-01-09T21:00', '2027-01-10T00:00')])).toEqual(Array(5).fill([null]))
  })

  it('each row has a key of its own, and the event as it came', () => {
    const trip = wholeDays('trip', '2027-01-01', '2027-02-28')
    const rows = scheduleRows([trip, timed('gym', '2027-01-12T09:00')], DAYS).flat()
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length)
    expect(rows.filter((r) => r.event === trip).map((r) => r.day)).toEqual(DAYS)
  })

  it('600 events, of which every sixth lasts for weeks, are laid out within a frame', () => {
    const events = Array.from({ length: 600 }, (_, i) => {
      const day = addDaysTo('2027-01-01', i % 50)
      return i % 6 === 0 ? wholeDays(`e${i}`, day, addDaysTo(day, 21)) : timed(`e${i}`, `${day}T09:00`, `${day}T10:00`)
    })
    const days = daysFrom('2027-01-10', 32)
    expect(timeBest(() => scheduleRows(events, days, 'America/New_York'), 5).ms).toBeLessThan(perfBudget(16))
  })
})

describe.each([
  ['in the same zone', 'America/New_York', 'America/New_York'],
  ['30 minutes ahead', 'Asia/Karachi', 'Asia/Kolkata'],
  ['west', 'Asia/Tokyo', 'America/Denver'],
  ['east', 'America/Los_Angeles', 'Pacific/Auckland'],
])('what a row says, the household %s', (_name, device, household) => {
  /** The times of `event` on each of `n` days from `first`. */
  const said = (event: DatedEvent, first: string, n: number) => {
    deviceIn(device)
    return daysFrom(first, n).map((day) => rowTimes(event, day, format, household))
  }

  it('an event of one day says what it always did', () => {
    expect(said(timed('a', '2027-01-15T16:00', '2027-01-15T17:30'), '2027-01-15', 1)).toEqual(['4:00 PM - 5:30 PM'])
    expect(said(timed('a', '2027-01-15T23:00', '2027-01-16T00:00'), '2027-01-15', 1)).toEqual(['11:00 PM - 12:00 AM'])
    expect(said(timed('a', '2027-01-15T16:00'), '2027-01-15', 1)).toEqual(['4:00 PM'])
    expect(said(wholeDays('a', '2027-01-15'), '2027-01-15', 1)).toEqual(['All day'])
  })

  it('all day for several days: which of them it is', () => {
    expect(said(wholeDays('a', '2027-01-30', '2027-02-02'), '2027-01-30', 4)).toEqual(['All day, day 1 of 4', 'All day, day 2 of 4', 'All day, day 3 of 4', 'All day, day 4 of 4'])
  })

  it('with times: from when on the first day, until when on the last', () => {
    expect(said(timed('a', '2027-01-15T18:00', '2027-01-17T11:00'), '2027-01-15', 3)).toEqual(['From 6:00 PM, day 1 of 3', 'All day, day 2 of 3', 'Until 11:00 AM, day 3 of 3'])
    expect(said(timed('a', '2027-01-15T09:00', '2027-01-16T17:00'), '2027-01-15', 2)).toEqual(['From 9:00 AM, day 1 of 2', 'Until 5:00 PM, day 2 of 2'])
    // To midnight, and from it: that day is all taken.
    expect(said(timed('a', '2027-01-15T18:00', '2027-01-18T00:00'), '2027-01-15', 3)).toEqual(['From 6:00 PM, day 1 of 3', 'All day, day 2 of 3', 'All day, day 3 of 3'])
    expect(said(timed('a', '2027-01-15T00:00', '2027-01-16T12:00'), '2027-01-15', 2)).toEqual(['All day, day 1 of 2', 'Until 12:00 PM, day 2 of 2'])
  })

  it('over one night: both times on the evening', () => {
    expect(said(timed('a', '2027-01-15T22:00', '2027-01-16T01:00'), '2027-01-15', 2)).toEqual(['10:00 PM - 1:00 AM, day 1 of 2', 'Until 1:00 AM, day 2 of 2'])
  })

  it('weeks long, over the clock changes of March and November', () => {
    for (const first of ['2027-03-01', '2027-10-20']) {
      const all = said(wholeDays('a', first, addDaysTo(first, 44)), first, 45)
      expect(all).toEqual(Array.from({ length: 45 }, (_, i) => `All day, day ${i + 1} of 45`))
    }
  })
})
