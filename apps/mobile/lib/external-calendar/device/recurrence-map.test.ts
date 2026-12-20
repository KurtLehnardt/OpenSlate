import { describe, expect, it, vi } from 'vitest'

vi.mock('expo-calendar', () => ({}))
const { nativeToRule, readNativeRepeat, ruleToNative } = await import('./recurrence-map')

describe('ruleToNative (R5.5)', () => {
  it('maps no rule to no recurrence', () => {
    expect(ruleToNative(null)).toEqual({ ok: true, rule: null })
    expect(ruleToNative('')).toEqual({ ok: true, rule: null })
  })

  it('maps the four presets', () => {
    expect(ruleToNative('RRULE:FREQ=DAILY')).toEqual({ ok: true, rule: { frequency: 'daily' } })
    expect(ruleToNative('RRULE:FREQ=WEEKLY')).toEqual({ ok: true, rule: { frequency: 'weekly' } })
    expect(ruleToNative('RRULE:FREQ=MONTHLY')).toEqual({ ok: true, rule: { frequency: 'monthly' } })
    expect(ruleToNative('RRULE:FREQ=YEARLY')).toEqual({ ok: true, rule: { frequency: 'yearly' } })
  })

  it('maps interval, weekdays and a count', () => {
    const r = ruleToNative('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;WKST=SU;COUNT=5')
    expect(r).toEqual({
      ok: true,
      rule: { frequency: 'weekly', interval: 2, daysOfTheWeek: [{ dayOfTheWeek: 2 }, { dayOfTheWeek: 4 }], occurrence: 5 },
    })
  })

  it('maps an end date to the end of that day', () => {
    const r = ruleToNative('RRULE:FREQ=DAILY;UNTIL=20261231')
    expect(r.ok).toBe(true)
    if (r.ok && r.rule?.endDate) {
      const d = new Date(r.rule.endDate)
      expect([d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()]).toEqual([2026, 12, 31, 23])
    } else {
      throw new Error('expected an end date')
    }
  })

  it('refuses a rule EventKit cannot express, with a reason', () => {
    const r = ruleToNative('RRULE:FREQ=MONTHLY;BYSETPOS=1;BYDAY=MO')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toMatch(/repeat/i)
  })
})

describe('nativeToRule', () => {
  it('reads a plain frequency as a preset rule', () => {
    expect(nativeToRule({ frequency: 'weekly' } as never)).toBe('RRULE:FREQ=WEEKLY')
    expect(nativeToRule(null)).toBeNull()
    expect(nativeToRule(undefined)).toBeNull()
  })

  it('reads interval, weekdays and a count back', () => {
    const rule = nativeToRule({
      frequency: 'weekly',
      interval: 2,
      daysOfTheWeek: [{ dayOfTheWeek: 2 }, { dayOfTheWeek: 4 }],
      occurrence: 5,
    } as never)
    expect(rule).toBe('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;WKST=SU;COUNT=5')
  })

  it('round trips the supported shapes', () => {
    for (const rule of ['RRULE:FREQ=DAILY', 'RRULE:FREQ=MONTHLY;INTERVAL=3', 'RRULE:FREQ=WEEKLY;BYDAY=TU,TH']) {
      const native = ruleToNative(rule)
      expect(native.ok).toBe(true)
      if (native.ok) expect(nativeToRule(native.rule as never)).toBe(rule)
    }
  })
})

describe('readNativeRepeat: rules the form cannot show stay read only', () => {
  it('has no repeat for no rule', () => {
    expect(readNativeRepeat(null)).toEqual({ rule: null, locked: false, description: null })
  })

  it('edits presets, intervals, weekly weekdays, counts and end dates', () => {
    expect(readNativeRepeat({ frequency: 'weekly' } as never)).toEqual({ rule: 'RRULE:FREQ=WEEKLY', locked: false, description: null })
    const weekly = readNativeRepeat({ frequency: 'weekly', interval: 2, daysOfTheWeek: [{ dayOfTheWeek: 2 }], occurrence: 4 } as never)
    expect(weekly.locked).toBe(false)
    expect(weekly.rule).toContain('INTERVAL=2')
  })

  it('locks a monthly rule on the nth weekday and describes it', () => {
    const r = readNativeRepeat({ frequency: 'monthly', daysOfTheWeek: [{ dayOfTheWeek: 3, weekNumber: 2 }] } as never)
    expect(r).toEqual({ rule: null, locked: true, description: 'Repeats monthly on the 2nd Tuesday' })
  })

  it('locks the last weekday of the month', () => {
    expect(readNativeRepeat({ frequency: 'monthly', daysOfTheWeek: [{ dayOfTheWeek: 6, weekNumber: -1 }] } as never).description).toBe(
      'Repeats monthly on the last Friday'
    )
  })

  it('locks monthly rules by day of the month and yearly rules by month', () => {
    expect(readNativeRepeat({ frequency: 'monthly', daysOfTheMonth: [1, 15] } as never)).toMatchObject({
      locked: true,
      description: 'Repeats monthly on day 1, 15 of the month',
    })
    expect(readNativeRepeat({ frequency: 'yearly', monthsOfTheYear: [3, 9] } as never)).toMatchObject({
      locked: true,
      description: 'Repeats yearly in March, September',
    })
  })

  it('locks weekdays on a rule that is not weekly, set positions and unknown frequencies', () => {
    expect(readNativeRepeat({ frequency: 'daily', daysOfTheWeek: [{ dayOfTheWeek: 2 }] } as never).locked).toBe(true)
    expect(readNativeRepeat({ frequency: 'monthly', setPositions: [-1] } as never).locked).toBe(true)
    expect(readNativeRepeat({ frequency: 'hourly' } as never)).toMatchObject({ locked: true, rule: null })
  })

  it('names the interval in the description', () => {
    expect(readNativeRepeat({ frequency: 'monthly', interval: 3, daysOfTheMonth: [-1] } as never).description).toBe(
      'Repeats every 3 months on day -1 of the month'
    )
  })
})
