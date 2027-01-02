import { describe, expect, it } from 'vitest'
import {
  adjacentMonthQueryRanges,
  eventsOnDay,
  monthQueryRange,
  wallClockRange,
} from './calendar-layout'
import { eventDays } from './event-days'
import { parseWallClock } from './wallclock'

/** Counts `new Intl.DateTimeFormat(...)` calls while `fn` runs; the real class does the work. */
function countFormatters(fn: () => void): number {
  const Real = Intl.DateTimeFormat
  let count = 0
  class Counting extends Real {
    constructor(...args: ConstructorParameters<typeof Real>) {
      super(...args)
      count++
    }
  }
  Intl.DateTimeFormat = Counting as typeof Intl.DateTimeFormat
  try {
    fn()
  } finally {
    Intl.DateTimeFormat = Real
  }
  return count
}

/** 300 one-hour events, 7 hours apart, from Christmas on: about what four busy calendars show in a month view. */
function monthOfEvents(n = 300): { id: string; start_time: string; end_time: string }[] {
  const out = []
  for (let i = 0; i < n; i++) {
    const s = new Date(Date.UTC(2026, 11, 25) + i * 7 * 3_600_000)
    const e = new Date(s.getTime() + 3_600_000)
    out.push({ id: String(i), start_time: s.toISOString(), end_time: e.toISOString() })
  }
  return out
}

describe('household time conversion cost (the month grid, every render pass)', () => {
  // A zone no other test converts in, so the shared per-zone formatter cache starts empty for it.
  const TZ = 'Asia/Kathmandu'

  it('converts 600 event times with one Intl.DateTimeFormat, not one per time', () => {
    const events = monthOfEvents()
    const built = countFormatters(() => {
      // What MonthView's `resolved` pass does: start and end of every event.
      for (const e of events) eventDays(e, TZ)
    })
    // Before: 600 per pass, and a month change ran several passes (each provider's answer, the local events).
    expect(built).toBeLessThanOrEqual(1)
  })

  it('the wall-clock strings that the views get need none at all', () => {
    const events = monthOfEvents().map((e) => ({ start_time: e.start_time.slice(0, 19), end_time: e.end_time.slice(0, 19) }))
    expect(countFormatters(() => events.forEach((e) => eventDays(e, 'Asia/Yangon')))).toBe(0)
  })

  it('the split view day pane reuses it too', () => {
    const events = monthOfEvents()
    eventDays(events[0], TZ) // warm the zone's formatter, so this test does not depend on the one above
    const built = countFormatters(() => {
      for (let d = 1; d <= 31; d++) eventsOnDay(events, new Date(2027, 0, d), TZ)
    })
    expect(built).toBe(0)
  })

  it('gives the same days as before (NPT, +5:45)', () => {
    // Midnight there is 18:15 UTC.
    expect(eventDays({ start_time: '2027-01-10T18:14:00.000Z', end_time: '2027-01-10T18:16:00.000Z' }, TZ)).toEqual({ first: '2027-01-10', last: '2027-01-11' })
  })
})

describe('adjacentMonthQueryRanges (prefetch keys must equal the ones the month view reads)', () => {
  it('December: November and January, exactly as monthQueryRange gives them after a month change', () => {
    const [previous, next] = adjacentMonthQueryRanges(new Date(2026, 11, 21))
    // MonthView moves with new Date(year, month + delta, 1).
    expect(previous).toEqual(monthQueryRange(new Date(2026, 11 - 1, 1)))
    expect(next).toEqual(monthQueryRange(new Date(2026, 11 + 1, 1)))
    expect(next).toEqual({ start: '2026-12-25T00:00:00', end: '2027-02-07T00:00:00' })
  })

  it('January: crosses back into the previous year', () => {
    const [previous, next] = adjacentMonthQueryRanges(new Date(2027, 0, 1))
    expect(previous).toEqual(monthQueryRange(new Date(2026, 11, 1)))
    expect(next).toEqual(monthQueryRange(new Date(2027, 1, 1)))
  })

  it('ignores the day of the month (the screen starts on today, not the 1st)', () => {
    expect(adjacentMonthQueryRanges(new Date(2026, 11, 31))).toEqual(adjacentMonthQueryRanges(new Date(2026, 11, 1)))
  })
})

describe('wallClockRange', () => {
  it('reads both bounds in the household zone', () => {
    const range = { start: '2026-12-25T00:00:00', end: '2027-02-07T00:00:00' }
    expect(wallClockRange(range, 'America/Denver')).toEqual({
      start: parseWallClock(range.start, 'America/Denver'),
      end: parseWallClock(range.end, 'America/Denver'),
    })
  })

  it('is null for an unreadable zone or bound, never a throw', () => {
    expect(wallClockRange({ start: '2026-12-25T00:00:00', end: '2027-02-07T00:00:00' }, 'Not/AZone')).toBeNull()
    expect(wallClockRange({ start: 'junk', end: '2027-02-07T00:00:00' }, 'UTC')).toBeNull()
  })
})
