import { describe, expect, it } from 'vitest'
import { addDaysToKey, weekDateKeys, weekRangeLabel, weekStart } from './meal-week'

const LA = 'America/Los_Angeles'
const NY = 'America/New_York'
const AKL = 'Pacific/Auckland'

describe('weekDateKeys', () => {
  it('Sunday 23:00 Los Angeles stays in the Monday-start week ending that Sunday', () => {
    // 2026-12-06 is a Sunday; 23:00 PST = 07:00Z on the 7th (UTC date is already Monday).
    const now = new Date('2026-12-07T07:00:00Z')
    expect(weekDateKeys(now, LA, 0)).toEqual([
      '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06',
    ])
  })

  it('Monday 23:00 Los Angeles is in the week starting that Monday', () => {
    // 2026-12-07 is a Monday; 23:00 PST = 07:00Z on the 8th.
    const now = new Date('2026-12-08T07:00:00Z')
    const keys = weekDateKeys(now, LA, 0)
    expect(keys[0]).toBe('2026-12-07')
    expect(keys[6]).toBe('2026-12-13')
  })

  it('Monday 23:00 Los Angeles would be Tuesday by UTC; column 0 is still Monday', () => {
    const now = new Date('2026-12-08T07:00:00Z')
    expect(weekDateKeys(now, LA, 0)[0]).toBe('2026-12-07')
    expect(now.toISOString().slice(0, 10)).toBe('2026-12-08')
  })

  it('Pacific/Auckland 01:00 Monday (still Sunday in UTC) is the new week', () => {
    // 2026-12-07 01:00 NZDT = 2026-12-06T12:00Z
    const now = new Date('2026-12-06T12:00:00Z')
    const keys = weekDateKeys(now, AKL, 0)
    expect(keys[0]).toBe('2026-12-07')
    expect(keys[6]).toBe('2026-12-13')
  })

  it('same instant, different households, different weeks', () => {
    const now = new Date('2026-12-06T12:00:00Z')
    expect(weekDateKeys(now, LA, 0)[0]).toBe('2026-11-30')
    expect(weekDateKeys(now, AKL, 0)[0]).toBe('2026-12-07')
  })

  it('spring-forward week (2026-03-08, New York) has seven consecutive days', () => {
    const now = new Date('2026-03-08T12:00:00Z')
    expect(weekDateKeys(now, NY, 0)).toEqual([
      '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-07', '2026-03-08',
    ])
    expect(weekDateKeys(now, NY, 1)).toEqual([
      '2026-03-09', '2026-03-10', '2026-03-11', '2026-03-12', '2026-03-13', '2026-03-14', '2026-03-15',
    ])
  })

  it('fall-back week (2026-11-01, New York) has seven consecutive days', () => {
    const now = new Date('2026-11-01T12:00:00Z')
    expect(weekDateKeys(now, NY, 0)).toEqual([
      '2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01',
    ])
    expect(weekDateKeys(now, NY, 1)[0]).toBe('2026-11-02')
  })

  it('navigates one week back and forward', () => {
    const now = new Date('2026-12-09T18:00:00Z')
    expect(weekDateKeys(now, LA, -1)[0]).toBe('2026-11-30')
    expect(weekDateKeys(now, LA, 0)[0]).toBe('2026-12-07')
    expect(weekDateKeys(now, LA, 1)[0]).toBe('2026-12-14')
    expect(weekDateKeys(now, LA, -1)[6]).toBe('2026-12-06')
  })

  it('crosses a year boundary', () => {
    const now = new Date('2026-12-30T20:00:00Z') // Wednesday
    expect(weekDateKeys(now, NY, 0)).toEqual([
      '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03',
    ])
    expect(weekDateKeys(now, NY, 1)[0]).toBe('2027-01-04')
    expect(weekDateKeys(new Date('2027-01-02T20:00:00Z'), NY, -1)[0]).toBe('2026-12-21')
  })

  it('supports Sunday-start weeks', () => {
    const now = new Date('2026-12-07T07:00:00Z') // Sunday 23:00 in LA
    expect(weekDateKeys(now, LA, 0, 0)[0]).toBe('2026-12-06')
    expect(weekStart(now, LA, 0)).toBe('2026-12-06')
    expect(weekStart(now, LA, 1)).toBe('2026-11-30')
  })

  it('falls back to the device zone without a household timezone, and for invalid zones', () => {
    const now = new Date('2026-12-09T18:00:00Z')
    expect(weekDateKeys(now, null)).toHaveLength(7)
    expect(weekDateKeys(now, 'Not/AZone')).toHaveLength(7)
  })

  it('returns no keys for an invalid date', () => {
    expect(weekDateKeys(new Date(NaN), LA)).toEqual([])
  })
})

describe('addDaysToKey / weekRangeLabel', () => {
  it('adds calendar days across DST and month ends', () => {
    expect(addDaysToKey('2026-03-07', 2)).toBe('2026-03-09')
    expect(addDaysToKey('2026-02-28', 1)).toBe('2026-03-01')
    expect(addDaysToKey('2026-01-01', -1)).toBe('2025-12-31')
  })

  it('labels a week range from its keys', () => {
    expect(weekRangeLabel(weekDateKeys(new Date('2026-12-30T20:00:00Z'), NY))).toBe('Dec 28 - Jan 3')
    expect(weekRangeLabel([])).toBe('')
  })
})
