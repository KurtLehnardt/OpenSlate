import { describe, expect, it } from 'vitest'
import { dateChipKeys, formatChipDate } from './date-chips'

describe('date chips', () => {
  it('lists consecutive keys around the anchor', () => {
    const keys = dateChipKeys('2026-12-10', 7, 60)
    expect(keys).toHaveLength(60)
    expect(keys[0]).toBe('2026-12-03')
    expect(keys[7]).toBe('2026-12-10')
    expect(keys[59]).toBe('2027-01-31')
  })
  it('crosses month ends and leap days', () => {
    expect(dateChipKeys('2028-02-27', 0, 4)).toEqual(['2028-02-27', '2028-02-28', '2028-02-29', '2028-03-01'])
  })
  it('formats like the event form', () => {
    expect(formatChipDate('2026-12-13')).toBe('Sun, Dec 13, 2026')
    expect(formatChipDate('2027-01-01')).toBe('Fri, Jan 1, 2027')
  })
})
