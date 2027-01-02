/**
 * "Is past" (Dim past events): the end has passed, in the household's zone; an
 * all-day event only when its last day is over.
 */
import { describe, expect, it } from 'vitest'
import { nextPastChange, pastTest, type EventTimes } from './past-events'
import { parseWallClock } from './wallclock'

const NY = 'America/New_York'
const at = (wall: string, tz = NY) => parseWallClock(wall, tz).getTime()
const past = (e: EventTimes, now: string, tz = NY) => pastTest(at(now, tz), tz)(e)

const timed = (start_time: string, end_time?: string): EventTimes => ({ start_time, end_time, all_day: false })
const allDay = (first: string, last: string): EventTimes => ({ start_time: `${first}T00:00:00`, end_time: `${last}T23:59:59`, all_day: true })

describe('a timed event', () => {
  const dentist = timed('2026-12-26T09:00:00', '2026-12-26T10:00:00')

  it('is past from its end on, not before', () => {
    expect(past(dentist, '2026-12-26T09:30:00')).toBe(false)
    expect(past(dentist, '2026-12-26T09:59:59')).toBe(false)
    expect(past(dentist, '2026-12-26T10:00:00')).toBe(true)
    expect(past(dentist, '2026-12-27T00:00:00')).toBe(true)
    expect(past(dentist, '2026-12-25T23:59:00')).toBe(false)
  })

  it('that ends at midnight is past from midnight', () => {
    const party = timed('2026-12-26T22:00:00', '2026-12-27T00:00:00')
    expect(past(party, '2026-12-26T23:59:59')).toBe(false)
    expect(past(party, '2026-12-27T00:00:00')).toBe(true)
  })

  it('over several days is past only after the last end', () => {
    const trip = timed('2026-12-24T18:00:00', '2026-12-28T11:00:00')
    expect(past(trip, '2026-12-27T23:00:00')).toBe(false)
    expect(past(trip, '2026-12-28T10:59:00')).toBe(false)
    expect(past(trip, '2026-12-28T11:00:00')).toBe(true)
  })

  it('with no later end lasts an hour, as the day and week grids draw it', () => {
    for (const end of [undefined, '2026-12-26T09:00:00', '2026-12-26T08:00:00']) {
      const e = timed('2026-12-26T09:00:00', end)
      expect(past(e, '2026-12-26T09:00:00'), String(end)).toBe(false)
      expect(past(e, '2026-12-26T09:59:59'), String(end)).toBe(false)
      expect(past(e, '2026-12-26T10:00:00'), String(end)).toBe(true)
    }
  })

  it('whose hour would run over midnight is past at midnight', () => {
    const late = timed('2026-12-26T23:30:00')
    expect(past(late, '2026-12-26T23:59:59')).toBe(false)
    expect(past(late, '2026-12-27T00:00:00')).toBe(true)
  })

  it('counts that hour as time passed, over the hour the clocks skip', () => {
    // 8 March 2026: 02:00 does not exist in New York.
    const early = timed('2026-03-08T01:30:00')
    expect(past(early, '2026-03-08T03:00:00')).toBe(false)
    expect(past(early, '2026-03-08T03:30:00')).toBe(true)
  })

  it('that is all day and has no end is over with its day', () => {
    const e: EventTimes = { start_time: '2026-12-26T00:00:00', all_day: true }
    expect(past(e, '2026-12-26T23:59:59')).toBe(false)
    expect(past(e, '2026-12-27T00:00:00')).toBe(true)
  })

  it('is read in the household zone, not the device or UTC', () => {
    const instant = Date.parse('2026-12-26T15:30:00Z') // 10:30 in New York, 04:30 on the 27th in Auckland
    expect(pastTest(instant, NY)(dentist)).toBe(true)
    expect(pastTest(instant, 'America/Los_Angeles')(dentist)).toBe(false) // 07:30 there
    expect(pastTest(instant, 'Pacific/Auckland')(dentist)).toBe(true)
  })

  it('that ends in the hour the clocks repeat stays past when they go back', () => {
    const early = timed('2026-11-01T01:00:00', '2026-11-01T01:30:00')
    const test = (iso: string) => pastTest(Date.parse(iso), NY)(early)
    expect(test('2026-11-01T05:29:00Z')).toBe(false) // 01:29 EDT
    expect(test('2026-11-01T05:30:00Z')).toBe(true) // 01:30 EDT
    expect(test('2026-11-01T06:10:00Z')).toBe(true) // 01:10 EST: the wall clock reads earlier than the end again
  })

  it('that ends in the hour the clocks skip is past once they have jumped by it', () => {
    const skipped = timed('2026-03-08T01:30:00', '2026-03-08T02:30:00')
    const test = (iso: string) => pastTest(Date.parse(iso), NY)(skipped)
    expect(test('2026-03-08T07:00:00Z')).toBe(false) // 03:00 EDT, 30 minutes after it started
    expect(test('2026-03-08T07:30:00Z')).toBe(true)
  })
})

describe('an all-day event', () => {
  it('is past only when its last day is over', () => {
    const one = allDay('2026-12-26', '2026-12-26')
    expect(past(one, '2026-12-26T00:00:00')).toBe(false)
    expect(past(one, '2026-12-26T23:59:59')).toBe(false)
    expect(past(one, '2026-12-27T00:00:00')).toBe(true)
    const three = allDay('2026-12-30', '2027-01-01')
    expect(past(three, '2027-01-01T23:00:00')).toBe(false)
    expect(past(three, '2027-01-02T00:00:00')).toBe(true)
  })

  it('whose end is stored as midnight of its last day keeps that day', () => {
    const stored: EventTimes = { start_time: '2026-12-26T00:00:00', end_time: '2026-12-26T00:00:00', all_day: true }
    expect(past(stored, '2026-12-26T12:00:00')).toBe(false)
    expect(past(stored, '2026-12-27T00:00:00')).toBe(true)
  })

  it('follows the household day, not the UTC one', () => {
    const one = allDay('2026-12-26', '2026-12-26')
    const instant = Date.parse('2026-12-27T02:00:00Z') // still the 26th in New York
    expect(pastTest(instant, NY)(one)).toBe(false)
    expect(pastTest(instant, 'UTC')(one)).toBe(true)
  })
})

describe('times that cannot be read', () => {
  it('are never past', () => {
    expect(past(timed('soon'), '2026-12-26T10:00:00')).toBe(false)
    expect(past({ start_time: 'soon', all_day: true }, '2026-12-26T10:00:00')).toBe(false)
  })
})

describe('nextPastChange: when to look again', () => {
  const now = at('2026-12-26T09:30:00')
  const next = (events: EventTimes[]) => nextPastChange(events, now, NY)

  it('is the next end of today', () => {
    expect(
      next([timed('2026-12-26T09:00:00', '2026-12-26T08:00:00'), timed('2026-12-26T11:00:00', '2026-12-26T12:00:00'), timed('2026-12-26T09:00:00', '2026-12-26T10:15:00')])
    ).toBe(at('2026-12-26T10:00:00'))
  })

  it('is the household midnight while anything ends later than today, or lasts all day', () => {
    const midnight = at('2026-12-27T00:00:00')
    expect(next([allDay('2026-12-26', '2026-12-26')])).toBe(midnight)
    expect(next([timed('2027-01-02T09:00:00', '2027-01-02T10:00:00')])).toBe(midnight)
    expect(next([timed('2026-12-26T23:00:00', '2026-12-27T00:00:00')])).toBe(midnight)
  })

  it('is nothing when every event shown is already past, so no timer is set', () => {
    expect(next([])).toBeNull()
    expect(next([timed('2026-12-26T08:00:00', '2026-12-26T09:00:00'), allDay('2026-12-25', '2026-12-25'), timed('soon')])).toBeNull()
  })

  it('crosses both clock changes to the true midnight', () => {
    const march = at('2026-03-08T00:30:00')
    expect(nextPastChange([allDay('2026-03-08', '2026-03-08')], march, NY)! - march).toBe(22.5 * 3_600_000)
    const november = at('2026-11-01T00:30:00')
    expect(nextPastChange([allDay('2026-11-01', '2026-11-01')], november, NY)! - november).toBe(24.5 * 3_600_000)
  })
})
