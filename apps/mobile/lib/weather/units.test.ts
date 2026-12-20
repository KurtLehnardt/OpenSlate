import { describe, expect, it } from 'vitest'
import { roundTemp, unitForLocale } from './units'

describe('R4 units', () => {
  it.each([
    ['en-US', 'f'],
    ['es-US', 'f'],
    ['en-LR', 'f'],
    ['my-MM', 'f'],
    ['en-GB', 'c'],
    ['de-DE', 'c'],
    ['fr-CA', 'c'],
    ['en', 'c'],
    ['', 'c'],
    ['zh-Hant-TW', 'c'],
    ['zh-Hans-US', 'f'],
    ['en_US', 'f'],
  ])('the default for %s is %s', (locale, unit) => {
    expect(unitForLocale(locale)).toBe(unit)
  })

  it('a non-string locale gives Celsius', () => {
    expect(unitForLocale(undefined as never)).toBe('c')
  })

  it('rounds to a whole degree and never shows minus zero', () => {
    expect(roundTemp(53.6)).toBe(54)
    expect(roundTemp(37.4)).toBe(37)
    expect(roundTemp(-0.4)).toBe(0)
    expect(Object.is(roundTemp(-0.4), -0)).toBe(false)
    expect(roundTemp(-3.5)).toBe(-3)
  })
})
