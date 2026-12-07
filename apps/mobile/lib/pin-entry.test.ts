import { describe, expect, it } from 'vitest'
import { appendPinDigit, canSubmitPin, deletePinDigit, pinDotCount, pinDotsLabel } from './pin-entry'

function type(digits: string): string {
  let pin = ''
  for (const d of digits) pin = appendPinDigit(pin, d)
  return pin
}

describe('pin keypad rules', () => {
  it('a 4 digit PIN can be submitted as soon as 4 digits are typed', () => {
    expect(canSubmitPin(type('123'))).toBe(false)
    expect(canSubmitPin(type('1234'))).toBe(true)
  })

  it('a 6 digit PIN can be submitted and a 7th digit is ignored', () => {
    expect(canSubmitPin(type('12345'))).toBe(true)
    expect(canSubmitPin(type('123456'))).toBe(true)
    expect(type('1234567')).toBe('123456')
  })

  it('nothing is submittable when empty', () => {
    expect(canSubmitPin('')).toBe(false)
  })

  it('ignores non-digit keys', () => {
    expect(appendPinDigit('12', 'x')).toBe('12')
    expect(appendPinDigit('12', '')).toBe('12')
    expect(appendPinDigit('12', '34')).toBe('12')
  })

  it('delete removes the last digit and is safe when empty', () => {
    expect(deletePinDigit('1234')).toBe('123')
    expect(canSubmitPin(deletePinDigit('1234'))).toBe(false)
    expect(deletePinDigit('')).toBe('')
  })

  it('draws 4 dots at first, then grows to 6 and no further', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map(pinDotCount)).toEqual([4, 4, 4, 4, 4, 5, 6, 6])
  })

  it('labels the dots for screen readers', () => {
    expect(pinDotsLabel(1)).toBe('1 digit entered. A PIN has 4 to 6 digits.')
    expect(pinDotsLabel(4)).toBe('4 digits entered. A PIN has 4 to 6 digits.')
  })
})
