import { describe, expect, it } from 'vitest'
import type { EventRecord } from './db/rows'
import {
  buildCustomRule,
  customFromRule,
  resolveRepeatRule,
  sameRule,
  describeCustomRepeat,
  parseRepeat,
  repeatNote,
  repeatProblem,
  weekdayOf,
  type CustomRepeat,
} from './event-repeat'
import { eventFieldsFromForm } from './event-series'
import { expandEventRows, isSeriesOccurrence, splitRule } from './recurrence'

const custom = (over: Partial<CustomRepeat>): CustomRepeat => ({
  freq: 'WEEKLY',
  interval: 1,
  byDay: [],
  end: { kind: 'never' },
  ...over,
})

function master(rule: string, start: string, end: string | null = null): EventRecord {
  return {
    id: 'm',
    household_id: 'h1',
    member_id: null,
    title: 'Event',
    description: null,
    start_time: start,
    end_time: end,
    all_day: false,
    location: null,
    color_override: null,
    reminder_minutes: null,
    recurrence_rule: rule,
    recurrence_parent_id: null,
    exdates: [],
    original_start: null,
    meal_id: null,
    countdown: false,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  }
}

const starts = (rows: { start_time: string }[]) => rows.map((r) => r.start_time)

describe('buildCustomRule', () => {
  it('writes every 2 weeks for 10 times', () => {
    expect(buildCustomRule(custom({ interval: 2, end: { kind: 'count', count: 10 } }))).toBe(
      'RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=10'
    )
  })

  it('omits INTERVAL=1 and writes BYDAY in week order before the end', () => {
    expect(buildCustomRule(custom({ byDay: ['WE', 'MO'], end: { kind: 'count', count: 4 } }))).toBe(
      'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4'
    )
    expect(buildCustomRule(custom({ interval: 3, byDay: ['FR'], end: { kind: 'until', date: '2026-12-31' } }))).toBe(
      'RRULE:FREQ=WEEKLY;INTERVAL=3;BYDAY=FR;WKST=SU;UNTIL=20261231T235959Z'
    )
  })

  it('drops BYDAY for non-weekly rules but never for a single weekday', () => {
    expect(buildCustomRule(custom({ freq: 'MONTHLY', interval: 2, byDay: ['MO'] }))).toBe('RRULE:FREQ=MONTHLY;INTERVAL=2')
    expect(buildCustomRule(custom({ byDay: ['TU'] }))).toBe('RRULE:FREQ=WEEKLY;BYDAY=TU')
    expect(buildCustomRule(custom({ byDay: ['TU', 'TH'] }))).toBe('RRULE:FREQ=WEEKLY;BYDAY=TU,TH')
  })

  it('writes WKST=SU whenever the interval is above 1 and any weekday is chosen', () => {
    expect(buildCustomRule(custom({ interval: 2, byDay: ['SU', 'MO'] }))).toBe('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,MO;WKST=SU')
    expect(buildCustomRule(custom({ interval: 2, byDay: ['SU', 'MO'], end: { kind: 'count', count: 6 } }))).toBe(
      'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,MO;WKST=SU;COUNT=6'
    )
    expect(buildCustomRule(custom({ interval: 2, byDay: ['MO'] }))).toBe('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;WKST=SU')
    expect(buildCustomRule(custom({ interval: 1, byDay: ['SU', 'MO'] }))).toBe('RRULE:FREQ=WEEKLY;BYDAY=SU,MO')
    expect(buildCustomRule(custom({ interval: 2, byDay: [] }))).toBe('RRULE:FREQ=WEEKLY;INTERVAL=2')
  })

  it('clamps interval to 1..99 and count to 1..999', () => {
    expect(buildCustomRule(custom({ freq: 'DAILY', interval: 500, end: { kind: 'count', count: 5000 } }))).toBe(
      'RRULE:FREQ=DAILY;INTERVAL=99;COUNT=999'
    )
    expect(buildCustomRule(custom({ freq: 'DAILY', interval: 0, end: { kind: 'count', count: 0 } }))).toBe(
      'RRULE:FREQ=DAILY;COUNT=1'
    )
  })

  it('ignores an unreadable end date', () => {
    expect(buildCustomRule(custom({ end: { kind: 'until', date: '2026-13-45' } }))).toBe('RRULE:FREQ=WEEKLY')
  })
})

describe('parseRepeat', () => {
  it('reads none and the four presets', () => {
    expect(parseRepeat(null)).toEqual({ kind: 'none' })
    expect(parseRepeat('')).toEqual({ kind: 'none' })
    for (const freq of ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'] as const) {
      expect(parseRepeat(`RRULE:FREQ=${freq}`)).toEqual({ kind: 'preset', freq })
    }
  })

  it('reads a custom rule', () => {
    expect(parseRepeat('RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=10')).toEqual({
      kind: 'custom',
      custom: custom({ interval: 2, end: { kind: 'count', count: 10 } }),
    })
    expect(parseRepeat('rrule:freq=weekly;byday=we,mo;until=20261231T235959Z')).toEqual({
      kind: 'custom',
      custom: custom({ byDay: ['MO', 'WE'], end: { kind: 'until', date: '2026-12-31' } }),
    })
    expect(parseRepeat('RRULE:FREQ=MONTHLY;UNTIL=20270101')).toMatchObject({
      kind: 'custom',
      custom: { end: { kind: 'until', date: '2027-01-01' } },
    })
  })

  it('keeps rules it cannot show as other', () => {
    for (const rule of [
      'RRULE:FREQ=MONTHLY;BYDAY=1MO',
      'RRULE:FREQ=MONTHLY;BYMONTHDAY=15',
      'RRULE:FREQ=WEEKLY;BYDAY=1MO',
      'RRULE:FREQ=DAILY;BYDAY=MO',
      'RRULE:FREQ=HOURLY',
      'RRULE:FREQ=DAILY;INTERVAL=100',
      'RRULE:FREQ=DAILY;INTERVAL=0',
      'RRULE:FREQ=DAILY;COUNT=2;UNTIL=20270101',
      'RRULE:FREQ=DAILY;COUNT=1000',
      'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,MO;WKST=MO',
      'RRULE:FREQ=DAILY;UNTIL=soon',
      'RRULE:INTERVAL=2',
      'RRULE:FREQ=DAILY;FREQ=WEEKLY',
      'garbage',
    ]) {
      expect(parseRepeat(rule)).toEqual({ kind: 'other', rule })
    }
  })

  it('round-trips every rule the builder writes', () => {
    const cases: CustomRepeat[] = [
      custom({ interval: 2, end: { kind: 'count', count: 10 } }),
      custom({ byDay: ['MO', 'WE', 'FR'] }),
      custom({ freq: 'DAILY', interval: 99 }),
      custom({ freq: 'MONTHLY', interval: 3, end: { kind: 'until', date: '2028-02-29' } }),
      custom({ freq: 'YEARLY', interval: 4, end: { kind: 'count', count: 999 } }),
      custom({ byDay: ['SU', 'SA'], interval: 2, end: { kind: 'until', date: '2026-06-30' } }),
      custom({ byDay: ['SU', 'MO'], interval: 2, end: { kind: 'count', count: 6 } }),
      custom({ byDay: ['WE'] }),
      custom({ byDay: ['TU'], interval: 3 }),
    ]
    for (const c of cases) {
      const rule = buildCustomRule(c)
      expect(parseRepeat(rule)).toEqual({ kind: 'custom', custom: c })
      expect(buildCustomRule((parseRepeat(rule) as { custom: CustomRepeat }).custom)).toBe(rule)
    }
  })
})

describe('describeCustomRepeat and checks', () => {
  it('describes the rule in words', () => {
    expect(describeCustomRepeat(custom({ interval: 2, end: { kind: 'count', count: 10 } }))).toBe('Every 2 weeks, 10 times')
    expect(describeCustomRepeat(custom({ freq: 'DAILY' }))).toBe('Every day')
    expect(describeCustomRepeat(custom({ byDay: ['WE', 'MO'], end: { kind: 'until', date: '2026-06-05' } }))).toBe(
      'Every week on Mon, Wed, until Jun 5, 2026'
    )
    expect(describeCustomRepeat(custom({ freq: 'MONTHLY', end: { kind: 'count', count: 1 } }))).toBe('Every month, 1 time')
  })

  it('finds the weekday of a date', () => {
    expect(weekdayOf('2026-03-08')).toBe('SU')
    expect(weekdayOf('2024-02-29')).toBe('TH')
  })

  it('rejects a start weekday outside the chosen days and an end before the start', () => {
    expect(repeatProblem(custom({ byDay: ['MO'] }), '2026-03-10')).toMatch(/Tuesday/)
    expect(repeatProblem(custom({ byDay: ['TU'] }), '2026-03-10')).toBeNull()
    expect(repeatProblem(custom({}), '2026-03-10')).toBeNull()
    expect(repeatProblem(custom({ end: { kind: 'until', date: '2026-03-09' } }), '2026-03-10')).toMatch(/before/)
    expect(repeatProblem(custom({ end: { kind: 'until', date: '' } }), '2026-03-10')).toMatch(/Pick/)
  })

  it('notes rules that skip periods', () => {
    expect(repeatNote(custom({ freq: 'MONTHLY' }), '2026-01-31')).toMatch(/31/)
    expect(repeatNote(custom({ freq: 'MONTHLY' }), '2026-01-28')).toBeNull()
    expect(repeatNote(custom({ freq: 'YEARLY' }), '2024-02-29')).toMatch(/leap/)
    expect(repeatNote(custom({ freq: 'YEARLY' }), '2024-02-28')).toBeNull()
  })
})

describe('expansion of custom rules', () => {
  it('runs every 2 weeks for 10 times', () => {
    const rule = buildCustomRule(custom({ interval: 2, end: { kind: 'count', count: 10 } }))
    const out = expandEventRows([master(rule, '2026-01-05T09:00:00', '2026-01-05T10:00:00')], '2026-01-01T00:00:00', '2027-01-01T00:00:00')
    expect(out).toHaveLength(10)
    expect(out[0].start_time).toBe('2026-01-05T09:00:00')
    expect(out[1].start_time).toBe('2026-01-19T09:00:00')
    expect(out[9].start_time).toBe('2026-05-11T09:00:00')
  })

  it('runs on chosen weekdays until an inclusive end date', () => {
    const rule = buildCustomRule(custom({ byDay: ['MO', 'WE'], end: { kind: 'until', date: '2026-01-14' } }))
    const out = expandEventRows([master(rule, '2026-01-05T18:30:00')], '2026-01-01T00:00:00', '2026-02-01T00:00:00')
    expect(starts(out)).toEqual(['2026-01-05T18:30:00', '2026-01-07T18:30:00', '2026-01-12T18:30:00', '2026-01-14T18:30:00'])
  })

  it('keeps the wall-clock time across the US spring and fall DST changes', () => {
    const rule = buildCustomRule(custom({ freq: 'DAILY', end: { kind: 'count', count: 300 } }))
    const out = expandEventRows([master(rule, '2026-03-01T09:00:00')], '2026-03-01T00:00:00', '2027-01-30T00:00:00')
    expect(out).toHaveLength(300)
    expect(out.every((o) => o.start_time.endsWith('T09:00:00'))).toBe(true)
    expect(starts(out)).toContain('2026-03-08T09:00:00')
    expect(starts(out)).toContain('2026-11-01T09:00:00')
  })

  it('keeps the wall-clock time across the Auckland DST changes', () => {
    const rule = buildCustomRule(custom({ interval: 1, byDay: ['SA', 'SU'] }))
    // NZ DST starts 2026-09-27 and ends 2027-04-04.
    const out = expandEventRows([master(rule, '2026-09-26T08:00:00')], '2026-09-20T00:00:00', '2026-10-05T00:00:00')
    expect(starts(out)).toEqual(['2026-09-26T08:00:00', '2026-09-27T08:00:00', '2026-10-03T08:00:00', '2026-10-04T08:00:00'])
    const fall = expandEventRows([master(rule, '2027-04-03T08:00:00')], '2027-04-01T00:00:00', '2027-04-06T00:00:00')
    expect(starts(fall)).toEqual(['2027-04-03T08:00:00', '2027-04-04T08:00:00'])
  })

  it('skips months without a 31st', () => {
    const rule = buildCustomRule(custom({ freq: 'MONTHLY' }))
    const out = expandEventRows([master(rule, '2026-01-31T09:00:00')], '2026-01-01T00:00:00', '2026-08-01T00:00:00')
    expect(starts(out)).toEqual(['2026-01-31T09:00:00', '2026-03-31T09:00:00', '2026-05-31T09:00:00', '2026-07-31T09:00:00'])
  })

  it('skips months without a 31st when the window starts years later', () => {
    const rule = buildCustomRule(custom({ freq: 'MONTHLY', interval: 1 }))
    const out = expandEventRows([master(rule, '2024-01-31T09:00:00')], '2026-01-01T00:00:00', '2026-06-01T00:00:00')
    expect(starts(out)).toEqual(['2026-01-31T09:00:00', '2026-03-31T09:00:00', '2026-05-31T09:00:00'])
  })

  it('repeats Feb 29 only in leap years, every year and every 4 years', () => {
    const yearly = buildCustomRule(custom({ freq: 'YEARLY' }))
    const out = expandEventRows([master(yearly, '2024-02-29T09:00:00')], '2024-01-01T00:00:00', '2033-01-01T00:00:00')
    expect(starts(out)).toEqual(['2024-02-29T09:00:00', '2028-02-29T09:00:00', '2032-02-29T09:00:00'])
    const every4 = buildCustomRule(custom({ freq: 'YEARLY', interval: 4, end: { kind: 'count', count: 3 } }))
    const out4 = expandEventRows([master(every4, '2024-02-29T09:00:00')], '2024-01-01T00:00:00', '2040-01-01T00:00:00')
    expect(starts(out4)).toEqual(['2024-02-29T09:00:00', '2028-02-29T09:00:00', '2032-02-29T09:00:00'])
  })

  it('monthly from the 30th skips February', () => {
    const rule = buildCustomRule(custom({ freq: 'MONTHLY', interval: 1, end: { kind: 'count', count: 3 } }))
    const out = expandEventRows([master(rule, '2026-01-30T09:00:00')], '2026-01-01T00:00:00', '2026-12-31T00:00:00')
    expect(starts(out)).toEqual(['2026-01-30T09:00:00', '2026-03-30T09:00:00', '2026-04-30T09:00:00'])
  })

  it('every 3 months from Nov 30 skips the February that has no 30th', () => {
    const rule = buildCustomRule(custom({ freq: 'MONTHLY', interval: 3, end: { kind: 'count', count: 3 } }))
    const out = expandEventRows([master(rule, '2025-11-30T09:00:00')], '2025-11-01T00:00:00', '2027-01-01T00:00:00')
    expect(starts(out)).toEqual(['2025-11-30T09:00:00', '2026-05-30T09:00:00', '2026-08-30T09:00:00'])
  })

  it('every 2 weeks on Sunday and Monday counts weeks from Sunday (WKST=SU)', () => {
    const rule = buildCustomRule(custom({ interval: 2, byDay: ['SU', 'MO'] }))
    const out = expandEventRows([master(rule, '2026-01-04T09:00:00')], '2026-01-01T00:00:00', '2026-02-01T00:00:00')
    expect(starts(out)).toEqual(['2026-01-04T09:00:00', '2026-01-05T09:00:00', '2026-01-18T09:00:00', '2026-01-19T09:00:00'])
  })
})

describe('custom rules with series edits', () => {
  it('splits a custom COUNT rule and keeps its interval and weekdays', () => {
    const rule = buildCustomRule(custom({ interval: 2, byDay: ['MO', 'WE'], end: { kind: 'count', count: 10 } }))
    const split = splitRule(rule, '2026-01-05T09:00:00', '2026-01-19T09:00:00')
    expect(split.before).toBe('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;WKST=SU;COUNT=2')
    expect(split.after).toBe('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;WKST=SU;COUNT=8')
    // Both halves still read back as custom rules.
    expect(parseRepeat(split.before).kind).toBe('custom')
    expect(parseRepeat(split.after).kind).toBe('custom')
  })

  it('splits a custom UNTIL rule at the day before the split', () => {
    const rule = buildCustomRule(custom({ interval: 3, end: { kind: 'until', date: '2026-12-31' } }))
    const split = splitRule(rule, '2026-01-05T09:00:00', '2026-02-09T09:00:00')
    expect(split.before).toBe('RRULE:FREQ=WEEKLY;INTERVAL=3;UNTIL=20260208T235959Z')
    expect(split.after).toBe(rule)
  })

  it('finds the slots of a custom rule', () => {
    const m = master(buildCustomRule(custom({ interval: 2 })), '2026-01-05T09:00:00')
    expect(isSeriesOccurrence(m, '2026-01-19T09:00:00')).toBe(true)
    expect(isSeriesOccurrence(m, '2026-01-12T09:00:00')).toBe(false)
  })

  it('clears color_override and the rule when the form reports them as undefined', () => {
    expect(eventFieldsFromForm({ color_override: undefined, recurrence_rule: undefined, title: 'x' })).toEqual({
      color_override: null,
      recurrence_rule: null,
      title: 'x',
    })
    expect(eventFieldsFromForm({ color_override: '#EF4444' })).toEqual({ color_override: '#EF4444' })
  })
})

describe('sameRule, customFromRule and resolveRepeatRule (the form save path)', () => {
  it('treats spelling differences as the same rule', () => {
    expect(sameRule('RRULE:FREQ=WEEKLY;INTERVAL=1', 'RRULE:FREQ=WEEKLY')).toBe(true)
    expect(sameRule('rrule:freq=weekly;byday=we,mo', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE')).toBe(true)
    expect(sameRule(null, '')).toBe(true)
    expect(sameRule(null, 'RRULE:FREQ=DAILY')).toBe(false)
    expect(sameRule('RRULE:FREQ=DAILY;INTERVAL=2', 'RRULE:FREQ=DAILY')).toBe(false)
    expect(sameRule('RRULE:FREQ=WEEKLY;BYDAY=MO', 'RRULE:FREQ=WEEKLY')).toBe(false)
  })

  it('keeps date-only UNTIL distinct from UNTIL with a time', () => {
    expect(sameRule('RRULE:FREQ=DAILY;UNTIL=20260309', 'RRULE:FREQ=DAILY;UNTIL=20260309T235959Z')).toBe(false)
  })

  it('starts Custom from the selected preset', () => {
    expect(customFromRule('RRULE:FREQ=MONTHLY')).toEqual(custom({ freq: 'MONTHLY' }))
    expect(customFromRule(null)).toEqual(custom({}))
    expect(customFromRule('RRULE:FREQ=MONTHLY;BYMONTHDAY=15')).toEqual(custom({}))
  })

  it('saves a Mon+Wed series edited from a Wednesday with Monday removed as Wednesdays', () => {
    // The form shows the Wednesday occurrence's date, the series starts on a Monday.
    const res = resolveRepeatRule({
      rule: null,
      custom: custom({ byDay: ['WE'] }),
      startDate: '2026-01-14',
      stored: 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE',
    })
    expect(res).toEqual({ rule: 'RRULE:FREQ=WEEKLY;BYDAY=WE', problem: null })
  })

  it('keeps the stored text when the picks mean the same thing', () => {
    const stored = 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=WE,MO;COUNT=10'
    const parsed = parseRepeat(stored)
    if (parsed.kind !== 'custom') throw new Error('expected custom')
    expect(resolveRepeatRule({ rule: null, custom: parsed.custom, startDate: '2026-01-05', stored })).toEqual({ rule: stored, problem: null })
    // The same custom repeat stored without WKST (written by another app) is kept as it is.
    const noWkst = 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=10'
    expect(resolveRepeatRule({ rule: null, custom: parsed.custom, startDate: '2026-01-05', stored: noWkst })).toEqual({ rule: noWkst, problem: null })
    // A preset spelled with INTERVAL=1 stays as stored when Weekly is still picked.
    expect(resolveRepeatRule({ rule: 'RRULE:FREQ=WEEKLY', custom: null, startDate: '2026-01-05', stored: 'RRULE:FREQ=WEEKLY;INTERVAL=1' })).toEqual({
      rule: 'RRULE:FREQ=WEEKLY;INTERVAL=1',
      problem: null,
    })
    // A real change writes the new rule.
    expect(resolveRepeatRule({ rule: 'RRULE:FREQ=DAILY', custom: null, startDate: '2026-01-05', stored })).toEqual({
      rule: 'RRULE:FREQ=DAILY',
      problem: null,
    })
    expect(resolveRepeatRule({ rule: null, custom: null, startDate: '2026-01-05', stored })).toEqual({ rule: null, problem: null })
  })

  it('reports a problem instead of a rule', () => {
    const res = resolveRepeatRule({ rule: null, custom: custom({ byDay: ['MO'] }), startDate: '2026-01-14', stored: null })
    expect(res.rule).toBeNull()
    expect(res.problem).toMatch(/Wednesday/)
  })
})
