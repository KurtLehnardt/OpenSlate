import { describe, expect, it } from 'vitest'
import type { EventRecord } from './db/rows'
import { RRule } from 'rrule'
import { expandRecurringEvents, type Event } from '@skylite/shared'
import {
  deletedFromMark,
  expandEventRows,
  fastForwardSeries,
  floating,
  fromFloating,
  isDeletedFromMark,
  isDeletedSlot,
  isSeriesOccurrence,
  occurrenceId,
  parseOccurrenceId,
  rangeBoundToWallClock,
  seriesEndBound,
  seriesLineage,
  shiftWallClock,
  splitRule,
  splitSeriesId,
} from './recurrence'
import { parseWallClock } from './wallclock'
import { perfBudget } from './testing/perf-budget'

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
    meal_id: null,
    countdown: false,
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

describe('series that came from one by splits (spec 8.11)', () => {
  it('the id names the first series and the day of the split', () => {
    const first = { id: 'abc-123', start_time: '2026-03-01T09:00:00' }
    const id = splitSeriesId(first, '2026-03-08T09:00:00')
    expect(id).toBe('abc-123.20260308')
    expect(seriesLineage(id)).toEqual({ root: 'abc-123', day: '2026-03-08' })
    expect(seriesLineage('abc-123')).toEqual({ root: 'abc-123', day: null })
    expect(seriesLineage('abc.20261341')).toEqual({ root: 'abc.20261341', day: null })
  })

  it('a series split off, and moved by two days since, counts its days back', () => {
    expect(splitSeriesId({ id: 'abc-123.20260308', start_time: '2026-03-10T09:00:00' }, '2026-03-15T09:00:00')).toBe('abc-123.20260313')
  })
})

describe('days deleted with "this and following" (spec 8.11)', () => {
  it('the mark covers every later slot, also when it moved with the series, and hides nothing in the calendar', () => {
    const mark = deletedFromMark('2026-03-01T09:00:00')
    expect(mark).toBe('2026-02-28T23:59:59')
    expect([isDeletedFromMark(mark), isDeletedFromMark('2026-03-01T09:00:00')]).toEqual([true, false])
    expect(isDeletedSlot([mark], '2026-02-28T09:00:00')).toBe(false)
    expect(isDeletedSlot([mark], '2026-03-01T09:00:00')).toBe(true)
    expect(isDeletedSlot([shiftWallClock(mark, 3_600_000)], '2026-03-01T10:00:00')).toBe(true)
    expect(isDeletedSlot(['2026-03-01T09:00:00'], '2026-03-02T09:00:00')).toBe(false)
    const row = ev({ recurrence_rule: 'FREQ=DAILY', start_time: '2026-02-27T09:00:00', exdates: [mark] })
    expect(expandEventRows([row], '2026-02-27T00:00:00', '2026-03-03T00:00:00')).toHaveLength(4)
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

describe('seriesEndBound', () => {
  it('is the UNTIL, or the last occurrence of a COUNT; null for a series that does not end or a rule it cannot read', () => {
    expect(seriesEndBound('RRULE:FREQ=DAILY;UNTIL=20260109T235959Z', '2026-01-01T09:00:00')).toBe('2026-01-09T23:59:59')
    expect(seriesEndBound('FREQ=WEEKLY;COUNT=10', '2026-12-03T17:00:00')).toBe('2027-02-04T17:00:00')
    expect(seriesEndBound('FREQ=WEEKLY;COUNT=2;UNTIL=20270101T000000Z', '2026-12-03T17:00:00')).toBe('2026-12-10T17:00:00')
    expect(seriesEndBound('RRULE:FREQ=WEEKLY', '2026-12-03T17:00:00')).toBeNull()
    expect(seriesEndBound('FREQ=DAILY;COUNT=1000000', '2026-12-03T17:00:00')).toBeNull()
    expect(seriesEndBound('nonsense', '2026-12-03T17:00:00')).toBeNull()
  })

  it("puts a split's old series before the new series starts, for UNTIL and COUNT, also when the edit moves the slot earlier", () => {
    for (const rule of ['RRULE:FREQ=WEEKLY', 'RRULE:FREQ=WEEKLY;COUNT=20']) {
      // Cut at the edited slot (8 Jan), or at its new, earlier start (6 Jan): updateFollowing cuts at the earlier.
      for (const newStart of ['2026-01-08T09:00:00', '2026-01-06T07:00:00']) {
        const cut = newStart < '2026-01-08T09:00:00' ? newStart : '2026-01-08T09:00:00'
        const before = splitRule(rule, '2026-01-01T09:00:00', cut).before!
        expect(seriesEndBound(before, '2026-01-01T09:00:00')! < newStart, `${rule} ${newStart}`).toBe(true)
      }
    }
  })
})

describe('wall-clock helpers', () => {
  it('shifts by wall-clock time, ignoring DST', () => {
    expect(shiftWallClock('2026-03-07T09:00:00', 86_400_000)).toBe('2026-03-08T09:00:00')
  })

  it('accepts wall-clock range bounds and rejects instants', () => {
    expect(rangeBoundToWallClock('2026-07-01T00:00:00')).toBe('2026-07-01T00:00:00')
    expect(() => rangeBoundToWallClock('2026-07-01T04:00:00.000Z')).toThrow(/wall-clock/)
    expect(() => rangeBoundToWallClock('nope')).toThrow()
  })
})

describe('isSeriesOccurrence', () => {
  const master = { start_time: '2020-01-06T09:00:00', recurrence_rule: 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE' }

  it('accepts slots of the series, also years after its start', () => {
    expect(isSeriesOccurrence(master, '2020-01-06T09:00:00')).toBe(true)
    expect(isSeriesOccurrence(master, '2026-03-04T09:00:00')).toBe(true)
  })

  it('rejects other days, other times and times before the start', () => {
    expect(isSeriesOccurrence(master, '2026-03-05T09:00:00')).toBe(false)
    expect(isSeriesOccurrence(master, '2026-03-04T10:00:00')).toBe(false)
    expect(isSeriesOccurrence(master, '2019-12-30T09:00:00')).toBe(false)
    expect(isSeriesOccurrence({ ...master, recurrence_rule: null }, '2020-01-06T09:00:00')).toBe(false)
  })
})

describe('fastForwardSeries', () => {
  /** Occurrences straight from rrule, stepping from the real series start (the slow path). */
  function reference(rule: string, start: string, from: Date, to: Date): string[] {
    const r = new RRule({ ...RRule.fromString(rule).origOptions, dtstart: floating(start) })
    return r.between(from, to, true).map(fromFloating)
  }
  function fast(rule: string, start: string, from: Date, to: Date): string[] {
    const ff = fastForwardSeries(rule, start, from)
    const r = new RRule({ ...RRule.fromString(ff.rule).origOptions, dtstart: floating(ff.start) })
    return r.between(from, to, true).map(fromFloating)
  }

  const RULES = [
    'RRULE:FREQ=DAILY',
    'RRULE:FREQ=DAILY;INTERVAL=3',
    'RRULE:FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR',
    'RRULE:FREQ=WEEKLY',
    'RRULE:FREQ=WEEKLY;INTERVAL=2',
    'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH,SU',
    'RRULE:FREQ=WEEKLY;INTERVAL=3;BYDAY=SA;WKST=SU',
    'RRULE:FREQ=MONTHLY',
    'RRULE:FREQ=MONTHLY;INTERVAL=2',
    'RRULE:FREQ=MONTHLY;BYDAY=2TU',
    'RRULE:FREQ=MONTHLY;BYDAY=-1FR;INTERVAL=3',
    'RRULE:FREQ=MONTHLY;BYMONTHDAY=15,-1',
    'RRULE:FREQ=YEARLY',
    'RRULE:FREQ=YEARLY;INTERVAL=2',
    'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU',
    'RRULE:FREQ=DAILY;UNTIL=20270615T235959Z',
  ]
  // Month-end, leap-day and DST-change starts (floating, but chosen on the
  // US and NZ change days so a zone leak would show).
  const STARTS = [
    '2019-01-31T09:00:00',
    '2020-02-29T23:30:00',
    '2021-03-14T02:30:00',
    '2022-04-03T00:00:00',
    '2023-11-05T01:30:00',
  ]
  const WINDOWS: [string, string][] = [
    ['2019-02-01T00:00:00', '2019-03-01T00:00:00'],
    ['2024-02-25T00:00:00', '2024-04-07T00:00:00'],
    ['2026-03-01T00:00:00', '2026-04-15T00:00:00'],
    ['2026-10-25T00:00:00', '2026-11-08T00:00:00'],
    ['2028-02-27T00:00:00', '2028-03-05T00:00:00'],
  ]

  it('gives exactly the occurrences of the unmodified rule for every rule, start and window', () => {
    let compared = 0
    for (const rule of RULES) {
      for (const start of STARTS) {
        for (const [a, b] of WINDOWS) {
          const from = floating(a)
          const to = floating(b)
          expect(fast(rule, start, from, to), `${rule} from ${start} in [${a}, ${b}]`).toEqual(reference(rule, start, from, to))
          compared++
        }
      }
    }
    expect(compared).toBe(RULES.length * STARTS.length * WINDOWS.length)
  }, perfBudget(30_000))

  it('matches the shared expandRecurringEvents through expandEventRows', () => {
    for (const rule of RULES) {
      const master = ev({ id: 'm', start_time: '2019-01-31T09:00:00', end_time: '2019-01-31T10:00:00', recurrence_rule: rule })
      for (const [a, b] of WINDOWS) {
        const shared = expandRecurringEvents(
          [{ ...master, start_time: `${master.start_time}Z`, end_time: `${master.end_time}Z` } as unknown as Event],
          new Date(floating(a).getTime() - 3_600_000),
          floating(b)
        )
          .map((i) => fromFloating(i.instanceStart))
          .filter((s) => s < b && shiftWallClock(s, 3_600_000) > a)
        expect(starts(expandEventRows([master], a, b)), `${rule} in [${a}, ${b}]`).toEqual(shared)
      }
    }
  })

  it('moves the start close to the window for rules without COUNT', () => {
    const ff = fastForwardSeries('RRULE:FREQ=DAILY', '2016-01-01T09:00:00', floating('2026-06-01T00:00:00'))
    expect(ff.start >= '2026-05-01T00:00:00' && ff.start < '2026-06-01T00:00:00').toBe(true)
    expect(fastForwardSeries('RRULE:FREQ=YEARLY', '2000-05-31T09:00:00', floating('2026-06-01T00:00:00')).start).toBe(
      '2025-01-01T09:00:00'
    )
  })

  it('leaves COUNT rules and windows near the start unchanged', () => {
    const from = floating('2026-06-01T00:00:00')
    expect(fastForwardSeries('RRULE:FREQ=DAILY;COUNT=5000', '2016-01-01T09:00:00', from)).toEqual({
      rule: 'RRULE:FREQ=DAILY;COUNT=5000',
      start: '2016-01-01T09:00:00',
    })
    expect(fastForwardSeries('RRULE:FREQ=WEEKLY', '2026-05-30T09:00:00', from).start).toBe('2026-05-30T09:00:00')
  })
})
