import { describe, expect, it } from 'vitest'
import { SLEEP_HINT_TEXT, describeSleepWindow, setTimeOfDay, splitTimeOfDay, toggleWeekday } from './sleep-form'

describe('time of day editing', () => {
  it('splits and replaces one half', () => {
    expect(splitTimeOfDay('21:45')).toEqual({ hour: 21, minute: 45 })
    expect(splitTimeOfDay('junk')).toEqual({ hour: 0, minute: 0 })
    expect(setTimeOfDay('21:45', { hour: 6 })).toBe('06:45')
    expect(setTimeOfDay('21:45', { minute: 0 })).toBe('21:00')
  })
})

describe('toggleWeekday', () => {
  it('adds in order and removes', () => {
    expect(toggleWeekday([1, 3], 2)).toEqual([1, 2, 3])
    expect(toggleWeekday([1, 2, 3], 2)).toEqual([1, 3])
  })
  it('keeps the last day', () => {
    expect(toggleWeekday([4], 4)).toEqual([4])
  })
})

describe('describeSleepWindow', () => {
  const fmt = (v: string) => `<${v}>`
  it('says overnight, same-day and off', () => {
    expect(describeSleepWindow({ bedtime: '21:00', wakeTime: '06:00' }, fmt)).toBe('Dark overnight, from <21:00> to <06:00> the next day.')
    expect(describeSleepWindow({ bedtime: '13:00', wakeTime: '15:00' }, fmt)).toBe('Dark from <13:00> to <15:00>.')
    expect(describeSleepWindow({ bedtime: '07:00', wakeTime: '07:00' }, fmt)).toMatch(/stays off/)
  })
})

describe('SLEEP_HINT_TEXT', () => {
  it('gives the same Guided Access answer as the screensaver screen: a time, with Sleep mode', () => {
    expect(SLEEP_HINT_TEXT).toContain('set its Display Auto-Lock to a time, not Never, or the screen stays lit')
  })
})
