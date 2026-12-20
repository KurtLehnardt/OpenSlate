import { describe, expect, it } from 'vitest'
import { describeCode, UNKNOWN_CONDITION, WEATHER_ICONS } from './codes'

const WMO_CODES = [0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 97, 99]

describe('R14 weather codes', () => {
  it.each(WMO_CODES)('code %i has a plain lower case label and a known icon', (code) => {
    const c = describeCode(code)
    expect(c.label).toMatch(/^[a-z][a-z ]+$/)
    expect(c.label).not.toBe(UNKNOWN_CONDITION.label)
    expect(WEATHER_ICONS).toContain(c.icon)
  })

  it('labels an unknown code "unknown"', () => {
    expect(describeCode(4).label).toBe('unknown')
  })

  it('maps clear to sunny and thunderstorms to the storm icon', () => {
    expect(describeCode(0)).toEqual({ label: 'sunny', icon: 'sunny' })
    expect(describeCode(95).icon).toBe('thunderstorm')
    expect(describeCode(73).icon).toBe('snow')
    expect(describeCode(63).icon).toBe('rainy')
  })

  it.each([4, 10, 44, 100, -1, 1.5, NaN, Infinity])('falls back for the unknown code %s', (code) => {
    expect(describeCode(code)).toEqual(UNKNOWN_CONDITION)
  })

  it('falls back for a value that is not a number', () => {
    expect(describeCode('0' as never)).toEqual(UNKNOWN_CONDITION)
    expect(describeCode(null as never)).toEqual(UNKNOWN_CONDITION)
  })
})
