import { describe, expect, it, vi } from 'vitest'

vi.mock('expo-calendar', () => ({}))
const { nativeToRule, ruleToNative } = await import('./recurrence-map')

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
