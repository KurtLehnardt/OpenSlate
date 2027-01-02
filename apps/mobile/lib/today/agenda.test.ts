import { afterEach, describe, expect, it } from 'vitest'
import { eventDays, isOnDay } from '../event-days'
import { perfBudget, timeBest } from '../testing/perf-budget'
import { parseWallClock } from '../wallclock'
import { agendaRange, buildAgenda, fitRows, type AgendaEvent } from './agenda'

const NEW_YORK = 'America/New_York'
const at = (wall: string, zone = NEW_YORK) => parseWallClock(`${wall}:00`, zone).getTime()

let n = 0
/** A timed event: 'YYYY-MM-DDTHH:mm' to 'YYYY-MM-DDTHH:mm' (the day may be left out of the end). */
function timed(title: string, start: string, end?: string): AgendaEvent {
  const full = end === undefined ? undefined : end.length === 5 ? `${start.slice(0, 11)}${end}` : end
  return { id: `e${++n}`, title, start_time: `${start}:00`, end_time: full && `${full}:00`, all_day: false }
}
const wholeDays = (title: string, first: string, last = first): AgendaEvent => ({
  id: `e${++n}`,
  title,
  start_time: `${first}T00:00:00`,
  end_time: `${last}T23:59:59`,
  all_day: true,
})

/** The agenda as titles, so a test reads like the screen. */
function read(events: AgendaEvent[], now: string | number, zone = NEW_YORK) {
  const a = buildAgenda(events, typeof now === 'number' ? now : at(now, zone), zone)
  return {
    today: a.today,
    allDay: a.allDay.map((c) => (c.days > 1 ? `${c.event.title} ${c.day}/${c.days}` : c.event.title)),
    running: a.running.map((e) => e.title),
    card: 'event' in a.card ? `${a.card.kind}: ${a.card.event.title}` : a.card.kind,
    later: a.later.map((e) => e.title),
    days: a.days.map((d) => `${d.key}: ${d.events.map((e) => (e.allDay ? `[${e.event.title}]` : e.event.title)).join(', ')}`),
    earlier: a.earlier,
    changesAt: a.changesAt,
  }
}

const busy = () => [
  timed('Call', '2027-05-13T20:15', '20:45'),
  timed('Breakfast club', '2027-05-13T07:30', '08:15'),
  timed('Soccer', '2027-05-13T16:00', '17:30'),
  timed('Piano', '2027-05-13T15:00', '15:30'),
  timed('Swim', '2027-05-13T17:45', '18:30'),
  wholeDays('Library books', '2027-05-13'),
  wholeDays('Grandma', '2027-05-12', '2027-05-15'),
  timed('School photos', '2027-05-14T08:00', '09:00'),
]

describe('buildAgenda', () => {
  it('sorts the day into all day, now, next, later, next days, and counts what is over', () => {
    expect(read(busy(), '2027-05-13T15:12')).toEqual({
      today: '2027-05-13',
      allDay: ['Grandma 2/4', 'Library books'],
      running: ['Piano'],
      card: 'next: Soccer',
      later: ['Swim', 'Call'],
      days: ['2027-05-14: School photos'],
      earlier: 1,
      changesAt: at('2027-05-13T15:30'),
    })
  })

  it('moves an event on at the very instant it starts and ends', () => {
    const events = [timed('A', '2027-05-13T10:00', '11:00'), timed('B', '2027-05-13T12:00', '13:00')]
    const ten = at('2027-05-13T10:00')
    expect(read(events, ten - 1)).toMatchObject({ running: [], card: 'next: A', later: ['B'], changesAt: ten })
    expect(read(events, ten)).toMatchObject({ running: ['A'], card: 'next: B', later: [], changesAt: at('2027-05-13T11:00') })
    expect(read(events, at('2027-05-13T11:00') - 1)).toMatchObject({ running: ['A'], earlier: 0 })
    expect(read(events, '2027-05-13T11:00')).toMatchObject({ running: [], card: 'next: B', earlier: 1, changesAt: at('2027-05-13T12:00') })
  })

  it('when nothing more starts, the running event is the card; of several, the one that ends first', () => {
    const events = [timed('Long', '2027-05-13T14:00', '18:00'), timed('Short', '2027-05-13T15:00', '16:00'), timed('Old', '2027-05-13T08:00', '09:00')]
    expect(read(events, '2027-05-13T15:12')).toMatchObject({ card: 'now: Short', running: ['Long'], earlier: 1 })
  })

  it('says what is true when nothing is left, and when there was nothing', () => {
    expect(read([timed('Old', '2027-05-13T08:00', '09:00')], '2027-05-13T20:00')).toMatchObject({ card: 'over', earlier: 1, changesAt: at('2027-05-14T00:00') })
    expect(read([], '2027-05-13T20:00')).toMatchObject({ card: 'empty', earlier: 0, days: [], changesAt: at('2027-05-14T00:00') })
    // An all-day event is neither over nor next.
    expect(read([wholeDays('Trip', '2027-05-13')], '2027-05-13T20:00')).toMatchObject({ card: 'empty', allDay: ['Trip'], earlier: 0 })
  })

  it('an event without an end lasts an hour, as in the calendar', () => {
    const events = [timed('Bus', '2027-05-13T15:00'), timed('Ends before it starts', '2027-05-13T15:30', '15:00')]
    expect(read(events, '2027-05-13T15:12')).toMatchObject({ running: ['Bus'], card: 'next: Ends before it starts' })
    expect(read(events, '2027-05-13T16:00')).toMatchObject({ card: 'now: Ends before it starts', earlier: 1, changesAt: at('2027-05-13T16:30') })
    // Late in the evening the hour stops at midnight: the event is on its own day only, as in the calendar.
    expect(read([timed('Late', '2027-05-13T23:30')], '2027-05-13T23:40')).toMatchObject({ card: 'now: Late', changesAt: at('2027-05-14T00:00') })
    expect(read([timed('Late', '2027-05-13T23:30')], '2027-05-14T00:10')).toMatchObject({ today: '2027-05-14', card: 'empty', earlier: 0 })
  })

  it('several that start together: the shorter first, then by title, whatever order they come in', () => {
    const events = [timed('Zoo', '2027-05-13T16:00', '17:00'), timed('Art', '2027-05-13T16:00', '17:00'), timed('Quick', '2027-05-13T16:00', '16:15')]
    for (const order of [events, [...events].reverse()]) {
      expect(read(order, '2027-05-13T15:00')).toMatchObject({ card: 'next: Quick', later: ['Art', 'Zoo'] })
    }
    expect(read(events, '2027-05-13T16:05')).toMatchObject({ card: 'now: Quick', running: ['Art', 'Zoo'] })
  })

  it('overlapping events are each what they are', () => {
    const events = [timed('Shift', '2027-05-13T09:00', '17:00'), timed('Lunch', '2027-05-13T12:00', '13:00'), timed('Visit', '2027-05-13T14:30', '16:00')]
    expect(read(events, '2027-05-13T12:30')).toMatchObject({ running: ['Lunch', 'Shift'], card: 'next: Visit' })
    expect(read(events, '2027-05-13T14:45')).toMatchObject({ card: 'now: Visit', running: ['Shift'], earlier: 1 })
  })

  it('over midnight: a row on the day it starts, running after midnight, then one of the earlier ones', () => {
    const party = timed('Party', '2027-05-13T21:00', '2027-05-14T01:00')
    expect(read([party], '2027-05-13T20:00')).toMatchObject({ card: 'next: Party', days: [] })
    expect(read([party], '2027-05-13T22:00')).toMatchObject({ card: 'now: Party', changesAt: at('2027-05-14T00:00') })
    expect(read([party], '2027-05-14T00:30')).toMatchObject({ card: 'now: Party', allDay: [], changesAt: at('2027-05-14T01:00') })
    expect(read([party], '2027-05-14T01:00')).toMatchObject({ card: 'over', earlier: 1 })
    // One that ends at midnight has nothing to do with the new day.
    expect(read([timed('Film', '2027-05-13T21:00', '2027-05-14T00:00')], '2027-05-14T00:00')).toMatchObject({ card: 'empty', earlier: 0 })
  })

  it('has an event on the days that every calendar view has it (lib/event-days.ts)', () => {
    const DAYS = Array.from({ length: 9 }, (_, i) => `2027-05-${String(10 + i).padStart(2, '0')}`)
    for (const from of ['00:00', '09:00', '23:00']) {
      for (const until of DAYS.slice(1, 6).flatMap((day) => [`${day}T00:00`, `${day}T00:01`, `${day}T23:59`])) {
        const event = timed('Camp', `2027-05-11T${from}`, until)
        const days = eventDays(event)
        if (event.end_time! <= event.start_time) continue
        const listed = DAYS.filter((day) => {
          const a = buildAgenda([event], at(`${day}T12:00`), NEW_YORK)
          return a.allDay.length + a.running.length + a.later.length + a.earlier + ('event' in a.card ? 1 : 0) > 0
        })
        expect(listed, `${event.start_time} to ${event.end_time}`).toEqual(DAYS.filter((day) => isOnDay(days!, day)))
      }
    }
  })

  it('several days with times: a row where it starts and ends, a chip on the days between', () => {
    const camp = timed('Camp', '2027-05-10T09:00', '2027-05-13T17:00')
    expect(read([camp], '2027-05-10T08:00')).toMatchObject({ card: 'next: Camp', allDay: [] })
    expect(read([camp], '2027-05-10T12:00')).toMatchObject({ card: 'now: Camp', allDay: [] })
    expect(read([camp], '2027-05-11T12:00')).toMatchObject({ card: 'empty', allDay: ['Camp 2/4'] })
    expect(read([camp], '2027-05-13T12:00')).toMatchObject({ card: 'now: Camp', allDay: [], changesAt: at('2027-05-13T17:00') })
    expect(read([camp], '2027-05-13T17:00')).toMatchObject({ card: 'over', earlier: 1 })
  })

  it('a timed event that covers the whole day is a chip', () => {
    expect(read([timed('Fast', '2027-05-13T00:00', '23:59')], '2027-05-13T12:00')).toMatchObject({ allDay: ['Fast'], card: 'empty' })
    expect(read([timed('Trip', '2027-05-13T00:00', '2027-05-15T00:00')], '2027-05-14T12:00')).toMatchObject({ allDay: ['Trip 2/2'] })
    expect(read([timed('Work', '2027-05-13T00:00', '22:00')], '2027-05-13T12:00')).toMatchObject({ allDay: [], card: 'now: Work' })
  })

  it('an all-day event stays until its last day is over, also one stored without an end', () => {
    const fair = wholeDays('Fair', '2027-05-12', '2027-05-13')
    expect(read([fair], '2027-05-13T23:59')).toMatchObject({ allDay: ['Fair 2/2'], earlier: 0 })
    expect(read([fair], '2027-05-14T00:00')).toMatchObject({ allDay: [], earlier: 0 })
    expect(read([{ ...wholeDays('Bare', '2027-05-13'), end_time: null }], '2027-05-13T09:00')).toMatchObject({ allDay: ['Bare'] })
  })

  it('the next seven days, each event once and all-day ones first; today and the eighth day are not among them', () => {
    const events = [
      timed('Dentist', '2027-05-14T15:30', '16:00'),
      wholeDays('Holiday', '2027-05-14', '2027-05-16'),
      timed('Night train', '2027-05-14T22:00', '2027-05-15T07:00'),
      timed('Last', '2027-05-20T23:00', '23:30'),
      timed('Too far', '2027-05-21T08:00', '09:00'),
      wholeDays('Already here', '2027-05-13', '2027-05-14'),
    ]
    expect(read(events, '2027-05-13T12:00').days).toEqual(['2027-05-14: [Holiday], Dentist, Night train', '2027-05-20: Last'])
  })

  it('reads just those days: the end is the start of the eighth day, by the calendar', () => {
    expect(agendaRange('2027-05-13')).toEqual({ start: '2027-05-13T00:00:00', end: '2027-05-21T00:00:00' })
    // Never by adding 24 hours: these weeks have a day of 23 and of 25 hours.
    expect(agendaRange('2027-03-10').end).toBe('2027-03-18T00:00:00')
    expect(agendaRange('2027-11-03').end).toBe('2027-11-11T00:00:00')
    expect(agendaRange('2027-12-28').end).toBe('2028-01-05T00:00:00')
  })

  it('leaves out what it cannot read, and survives a zone it does not know', () => {
    expect(read([{ id: 'x', title: 'Broken', start_time: 'soon' }, timed('Fine', '2027-05-13T16:00', '17:00')], '2027-05-13T15:00')).toMatchObject({ card: 'next: Fine' })
    expect(() => buildAgenda(busy(), at('2027-05-13T15:12'), 'Nowhere/City')).not.toThrow()
  })

  describe('clock changes', () => {
    it('the hour that is missing (New York, March 14, 2027): instants, not wall-clock differences', () => {
      const events = [timed('Early shift', '2027-03-14T01:30', '03:30'), timed('In the gap', '2027-03-14T02:30', '03:45')]
      // 1:30 EST to 3:30 EDT is one hour.
      const start = at('2027-03-14T01:30')
      expect(read(events, start)).toMatchObject({ running: ['Early shift'], changesAt: start + 30 * 60_000 + 30 * 60_000 })
      expect(read(events, start + 60 * 60_000)).toMatchObject({ card: 'now: In the gap', earlier: 1 })
      // The day has 23 hours.
      expect(read([], '2027-03-14T00:00').changesAt - at('2027-03-14T00:00')).toBe(23 * 3_600_000)
    })

    it('the hour that comes twice (New York, November 7, 2027): what began in the first is not to come in the second', () => {
      const events = [timed('Feed', '2027-11-07T01:30', '01:45')]
      const first = at('2027-11-07T01:30')
      expect(read(events, first - 60_000)).toMatchObject({ card: 'next: Feed' })
      expect(read(events, first)).toMatchObject({ card: 'now: Feed' })
      // 1:10 for the second time: the clock shows less than 1:30, and it is over.
      expect(read(events, first + 40 * 60_000)).toMatchObject({ card: 'over', earlier: 1 })
      expect(read([], '2027-11-07T00:00').changesAt - at('2027-11-07T00:00')).toBe(25 * 3_600_000)
    })

    it('a zone that changes at midnight (Havana)', () => {
      const havana = 'America/Havana'
      // March 14 begins at 1:00: midnight does not exist.
      const events = [timed('Tea', '2027-03-14T01:30', '02:00'), wholeDays('Trip', '2027-03-13', '2027-03-15')]
      const before = at('2027-03-13T23:59', havana)
      expect(read(events, before, havana)).toMatchObject({ today: '2027-03-13', allDay: ['Trip 1/3'], changesAt: before + 60_000, days: ['2027-03-14: Tea'] })
      expect(read(events, before + 60_000, havana)).toMatchObject({ today: '2027-03-14', allDay: ['Trip 2/3'], card: 'next: Tea', changesAt: before + 31 * 60_000 })
      // November 7 has midnight twice, and is one day.
      const night = at('2027-11-07T00:30', havana)
      expect(read([], night, havana).today).toBe('2027-11-07')
      expect(read([], night + 60 * 60_000, havana)).toMatchObject({ today: '2027-11-07', changesAt: at('2027-11-08T00:00', havana) })
    })
  })

  describe('a device in another zone', () => {
    const device = process.env.TZ
    afterEach(() => {
      process.env.TZ = device
    })
    it('shows the household day, whatever the device says', () => {
      const now = at('2027-05-13T21:00')
      const events = busy()
      const home = read(events, now)
      expect(home).toMatchObject({ today: '2027-05-13', card: 'over', earlier: 5 })
      for (const zone of ['Asia/Tokyo', 'Pacific/Honolulu', 'UTC']) {
        process.env.TZ = zone
        expect(read(events, now)).toEqual(home)
      }
    })
  })

  it('200 events stay under one frame', () => {
    const events = Array.from({ length: 200 }, (_, i) =>
      timed(`Event ${i}`, `2027-05-${13 + (i % 8)}T${String(6 + (i % 16)).padStart(2, '0')}:${String((i * 7) % 60).padStart(2, '0')}`))
    const now = at('2027-05-13T12:00')
    expect(timeBest(() => buildAgenda(events, now, NEW_YORK), 5).ms).toBeLessThan(perfBudget(16))
  })
})

describe('fitRows', () => {
  it('counts whole rows only', () => {
    expect(fitRows([60, 120, 180], 50)).toBe(0)
    expect(fitRows([60, 120, 180], 119)).toBe(1)
    expect(fitRows([60, 120, 180], 120)).toBe(2)
    expect(fitRows([60, 120, 180], 150)).toBe(2)
    expect(fitRows([60, 120, 180], 500)).toBe(3)
    expect(fitRows([], 500)).toBe(0)
  })
  it('allows for the pixel grid, not for more', () => {
    expect(fitRows([60.33], 60)).toBe(1)
    expect(fitRows([61], 60)).toBe(0)
  })
  it('a small row after one that does not fit is not shown either', () => {
    expect(fitRows([60, 220, 100], 120)).toBe(1)
  })
})
