import { describe, expect, it } from 'vitest'
import { expandOccurrences, type StoredEvent } from './occurrences'

const base = (over: Partial<StoredEvent>): StoredEvent => ({
  id: 'e',
  title: 'Standup',
  start_time: '2026-03-02T09:00:00',
  all_day: false,
  reminder_minutes: null,
  recurrence_rule: null,
  recurrence_parent_id: null,
  exdates: [],
  original_start: null,
  ...over,
})

describe('expandOccurrences', () => {
  it('passes single events through when inside the range', () => {
    const out = expandOccurrences(
      [base({ id: 'in', start_time: '2026-03-03T10:00:00' }), base({ id: 'out', start_time: '2026-04-03T10:00:00' })],
      '2026-03-01T00:00:00',
      '2026-03-10T00:00:00'
    )
    expect(out.map((o) => o.id)).toEqual(['in'])
  })

  it('expands weekly on the wall clock, across the DST change', () => {
    const out = expandOccurrences(
      [base({ recurrence_rule: 'RRULE:FREQ=WEEKLY;BYDAY=MO' })],
      '2026-03-01T00:00:00',
      '2026-03-24T00:00:00'
    )
    expect(out.map((o) => o.start_time)).toEqual([
      '2026-03-02T09:00:00',
      '2026-03-09T09:00:00', // still 09:00 although DST began on 03-08
      '2026-03-16T09:00:00',
      '2026-03-23T09:00:00',
    ])
  })

  it('removes exdates and occurrences replaced by an override, and emits the override', () => {
    const master = base({
      recurrence_rule: 'RRULE:FREQ=WEEKLY;BYDAY=MO',
      exdates: ['2026-03-09T09:00:00'],
    })
    const override = base({
      id: 'o',
      title: 'Moved standup',
      start_time: '2026-03-17T11:00:00',
      recurrence_parent_id: 'e',
      original_start: '2026-03-16T09:00:00',
    })
    const out = expandOccurrences([master, override], '2026-03-01T00:00:00', '2026-03-24T00:00:00')
    expect(out.map((o) => [o.id, o.start_time])).toEqual([
      ['e', '2026-03-02T09:00:00'],
      ['o', '2026-03-17T11:00:00'],
      ['e', '2026-03-23T09:00:00'],
    ])
  })

  it('skips a series with an unparseable rule instead of throwing', () => {
    const out = expandOccurrences([base({ recurrence_rule: 'RRULE:FREQ=NOPE' })], '2026-03-01T00:00:00', '2026-03-24T00:00:00')
    expect(out).toEqual([])
  })

  it('returns nothing for a malformed range', () => {
    expect(expandOccurrences([base({})], 'x', 'y')).toEqual([])
  })
})
