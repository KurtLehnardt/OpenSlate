import { describe, expect, it } from 'vitest'
import { chipLabel, chipText, dayRowLabel, daysFrom, todayEntry, updatedLabel, weekdayName } from './labels'

const D = (date: string, code: number, high: number, low: number) => ({ date, code, high, low })
const DAYS = [D('2026-12-20', 0, 54, 38), D('2026-12-21', 2, 49, 30), D('2026-12-22', 61, 48, 39), D('2026-12-23', 71, -3, -12)]

describe('R15 spoken labels', () => {
  it('reads today as the issue asks', () => {
    expect(chipLabel(DAYS[0])).toBe('Today, sunny, high 54, low 38')
  })

  it('says minus for a negative temperature so VoiceOver does not skip it', () => {
    expect(chipLabel(DAYS[3])).toBe('Today, light snow, high minus 3, low minus 12')
    expect(dayRowLabel(DAYS[3], '2026-12-20')).toBe('Wednesday, light snow, high minus 3, low minus 12')
  })

  it('reads a row with the weekday, or Today and Tomorrow', () => {
    expect(dayRowLabel(DAYS[0], '2026-12-20')).toBe('Today, sunny, high 54, low 38')
    expect(dayRowLabel(DAYS[1], '2026-12-20')).toBe('Tomorrow, partly cloudy, high 49, low 30')
    expect(dayRowLabel(DAYS[2], '2026-12-20')).toBe('Tuesday, light rain, high 48, low 39')
  })

  it('names weekdays from the date key whatever the device time zone', () => {
    expect(weekdayName('2026-12-20')).toBe('Sunday')
    expect(weekdayName('2026-12-26')).toBe('Saturday')
    expect(weekdayName('bad')).toBe('')
  })

  it('shows the chip as high over low with a degree sign and a real minus', () => {
    expect(chipText(DAYS[0])).toBe('54°/38°')
    expect(chipText(DAYS[3])).toBe('−3°/−12°')
  })

  it('says when the forecast was updated using the caller\'s time formatter', () => {
    expect(updatedLabel(1_000_000, () => '3:30 PM')).toBe('Updated 3:30 PM')
  })
})

describe('which days show', () => {
  it('finds today, or nothing when the forecast has gone stale', () => {
    expect(todayEntry(DAYS, '2026-12-21')).toEqual(DAYS[1])
    expect(todayEntry(DAYS, '2026-12-30')).toBeNull()
    expect(todayEntry(DAYS, '2026-12-19')).toBeNull()
    expect(todayEntry([], '2026-12-20')).toBeNull()
  })

  it('lists today and later days only', () => {
    expect(daysFrom(DAYS, '2026-12-22').map((d) => d.date)).toEqual(['2026-12-22', '2026-12-23'])
    expect(daysFrom(DAYS, '2027-01-01')).toEqual([])
  })
})
