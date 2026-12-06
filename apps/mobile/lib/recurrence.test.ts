import { describe, expect, it } from 'vitest'
import type { EventRecord } from './db/rows'
import {
  expandEventRows,
  occurrenceId,
  parseOccurrenceId,
  rangeBoundToWallClock,
  shiftWallClock,
  splitRule,
} from './recurrence'
import { parseWallClock } from './wallclock'

let n = 0
function ev(over: Partial<EventRecord>): EventRecord {
  n += 1
  return {
    id: over.id ?? `e${n}`,
    household_id: 'h1',
    member_id: null,
    title: 'Event',
    description: null,
    start_time: '2026-01-01T09:00:00',
    end_time: '2026-01-01T10:00:00',
    all_day: false,
    location: null,
    color_override: null,
    reminder_minutes: null,
    recurrence_rule: null,
    recurrence_parent_id: null,
    exdates: [],
    original_start: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...over,
  }
}

const starts = (xs: { start_time: string }[]) => xs.map((x) => x.start_time)

describe('occurrence ids', () => {
  it('round-trips series id and occurrence start', () => {
    const id = occurrenceId('abc-123', '2026-03-08T09:00:00')
    expect(id).toBe('abc-123~20260308T090000')
    expect(parseOccurrenceId(id)).toEqual({ seriesId: 'abc-123', occurrenceStart: '2026-03-08T09:00:00' })
  })

  it('returns null for plain ids and malformed stamps', () => {
    expect(parseOccurrenceId('abc-123')).toBeNull()
    expect(parseOccurrenceId('abc~2026')).toBeNull()
    expect(parseOccurrenceId('abc~20261341T090000')).toBeNull()
    expect(parseOccurrenceId('~20260308T090000')).toBeNull()
  })
})

describe('expandEventRows', () => {
  it('shows a daily series in a month long after it started', () => {
    const master = ev({ id: 'm', recurrence_rule: 'RRULE:FREQ=DAILY' })
    const out = expandEventRows([master], '2026-06-01T00:00:00', '2026-07-01T00:00:00')
    expect(out).toHaveLength(30)
    expect(out[0]).toMatchObject({
      id: 'm~20260601T090000',
      start_time: '2026-06-01T09:00:00',
      end_time: '2026-06-01T10:00:00',
      series_id: 'm',
      occurrence_start: '2026-06-01T09:00:00',
    })
    expect(new Set(out.map((o) => o.id)).size).toBe(30)
  })

  it('removes exdates from a weekly series', () => {
    const master = ev({
      id: 'w',
      start_time: '2026-01-05T18:00:00',
      end_time: '2026-01-05T19:00:00',
      recurrence_rule: 'RRULE:FREQ=WEEKLY',
      exdates: ['2026-01-19T18:00:00'],
    })
    const out = expandEventRows([master], '2026-01-01T00:00:00', '2026-02-01T00:00:00')
    expect(starts(out)).toEqual(['2026-01-05T18:00:00', '2026-01-12T18:00:00', '2026-01-26T18:00:00'])
  })

  it('replaces an occurrence with its override row, shown at the override time', () => {
    const master = ev({ id: 'm', recurrence_rule: 'RRULE:FREQ=DAILY;COUNT=3' })
    const override = ev({
      id: 'o',
      title: 'Moved',
      start_time: '2026-01-02T14:00:00',
      end_time: '2026-01-02T15:00:00',
      recurrence_parent_id: 'm',
      original_start: '2026-01-02T09:00:00',
    })
    const out = expandEventRows([master, override], '2026-01-01T00:00:00', '2026-01-10T00:00:00')
    expect(out.map((o) => [o.id, o.start_time])).toEqual([
      ['m~20260101T090000', '2026-01-01T09:00:00'],
      ['o', '2026-01-02T14:00:00'],
      ['m~20260103T090000', '2026-01-03T09:00:00'],
    ])
    expect(out[1]).toMatchObject({ series_id: 'm', occurrence_start: '2026-01-02T09:00:00' })
  })

  it.each([
    ['March (spring forward)', '2026-03-01T00:00:00', '2026-03-15T00:00:00', '2026-03-08'],
    ['November (fall back)', '2026-10-25T00:00:00', '2026-11-08T00:00:00', '2026-11-01'],
  ])('keeps 09:00 at 09:00 across the New York DST change in %s', (_label, from, to, dstDay) => {
    const master = ev({ start_time: '2026-01-01T09:00:00', end_time: '2026-01-01T09:30:00', recurrence_rule: 'RRULE:FREQ=DAILY' })
    const out = expandEventRows([master], from, to)
    expect(out).toHaveLength(14)
    for (const o of out) {
      expect(o.start_time.slice(11)).toBe('09:00:00')
      expect(o.end_time!.slice(11)).toBe('09:30:00')
    }
    // And the instants really are 09:00 New York time on both sides of the change.
    const before = out.find((o) => o.start_time < `${dstDay}T00:00:00`)!
    const after = out.find((o) => o.start_time > `${dstDay}T23:59:59`)!
    for (const o of [before, after]) {
      const hour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' })
        .format(parseWallClock(o.start_time, 'America/New_York'))
      expect(Number(hour)).toBe(9)
    }
  })

  it('expands all-day series', () => {
    const master = ev({
      start_time: '2026-02-01T00:00:00',
      end_time: '2026-02-01T23:59:59',
      all_day: true,
      recurrence_rule: 'RRULE:FREQ=MONTHLY',
    })
    const out = expandEventRows([master], '2026-03-01T00:00:00', '2026-05-01T00:00:00')
    expect(out.map((o) => [o.start_time, o.end_time, o.all_day])).toEqual([
      ['2026-03-01T00:00:00', '2026-03-01T23:59:59', true],
      ['2026-04-01T00:00:00', '2026-04-01T23:59:59', true],
    ])
  })

  it('finds an overnight occurrence that started before the range', () => {
    const master = ev({ start_time: '2026-01-01T22:00:00', end_time: '2026-01-02T02:00:00', recurrence_rule: 'RRULE:FREQ=DAILY' })
    const out = expandEventRows([master], '2026-01-10T00:00:00', '2026-01-11T00:00:00')
    expect(starts(out)).toEqual(['2026-01-09T22:00:00', '2026-01-10T22:00:00'])
  })

  it('treats the range as [start, end)', () => {
    const atStart = ev({ start_time: '2026-01-10T00:00:00', end_time: null })
    const atEnd = ev({ start_time: '2026-01-11T00:00:00', end_time: null })
    const endsAtStart = ev({ start_time: '2026-01-09T23:00:00', end_time: '2026-01-10T00:00:00' })
    const out = expandEventRows([atStart, atEnd, endsAtStart], '2026-01-10T00:00:00', '2026-01-11T00:00:00')
    expect(out.map((o) => o.id)).toEqual([atStart.id])
  })

  it('shows an unparseable rule as the single event', () => {
    const master = ev({ id: 'bad', start_time: '2026-01-05T09:00:00', end_time: null, recurrence_rule: 'RRULE:FREQ=NOPE' })
    const out = expandEventRows([master], '2026-01-01T00:00:00', '2026-02-01T00:00:00')
    expect(out.map((o) => o.id)).toEqual(['bad'])
  })
})

describe('splitRule', () => {
  it('ends the old series on the day before the split (floating UNTIL)', () => {
    expect(splitRule('RRULE:FREQ=DAILY', '2026-01-01T09:00:00', '2026-01-10T09:00:00')).toEqual({
      before: 'RRULE:FREQ=DAILY;UNTIL=20260109T235959Z',
      after: 'RRULE:FREQ=DAILY',
    })
  })

  it('divides a COUNT between the halves', () => {
    expect(splitRule('RRULE:FREQ=DAILY;COUNT=10', '2026-01-01T09:00:00', '2026-01-04T09:00:00')).toEqual({
      before: 'RRULE:FREQ=DAILY;COUNT=3',
      after: 'RRULE:FREQ=DAILY;COUNT=7',
    })
  })

  it('leaves nothing before a split at the series start', () => {
    expect(splitRule('RRULE:FREQ=WEEKLY', '2026-01-01T09:00:00', '2026-01-01T09:00:00').before).toBeNull()
  })
})

describe('wall-clock helpers', () => {
  it('shifts by wall-clock time, ignoring DST', () => {
    expect(shiftWallClock('2026-03-07T09:00:00', 86_400_000)).toBe('2026-03-08T09:00:00')
  })

  it('converts instant range bounds into the household zone and keeps wall-clock bounds', () => {
    expect(rangeBoundToWallClock('2026-07-01T04:00:00.000Z', 'America/New_York')).toBe('2026-07-01T00:00:00')
    expect(rangeBoundToWallClock('2026-07-01T00:00:00', 'America/New_York')).toBe('2026-07-01T00:00:00')
    expect(() => rangeBoundToWallClock('nope', 'UTC')).toThrow()
  })
})
