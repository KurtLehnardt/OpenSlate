import { describe, it, expect } from 'vitest'
import {
  getTimeFormat,
  formatHourLabel,
  formatHourLabelShort,
  formatTime,
  formatTimeString,
  generate5MinIntervals,
  formatDateForInput,
  formatTimeForInput,
  formatDateDefault,
  roundTo5Min,
  addMinutesToTime,
} from '@/lib/time-format'

/**
 * The host timezone is pinned to America/Chicago by vitest.config.ts, so the
 * local-timezone formatters below can assert real values rather than shapes.
 */

describe('getTimeFormat', () => {
  it('defaults to 12h when settings are absent', () => {
    expect(getTimeFormat(null)).toBe('12h')
    expect(getTimeFormat(undefined)).toBe('12h')
  })

  it('defaults to 12h when settings are not an object', () => {
    expect(getTimeFormat('24h')).toBe('12h')
  })

  it('defaults to 12h when the key is missing', () => {
    expect(getTimeFormat({})).toBe('12h')
  })

  it('reads 24h from settings', () => {
    expect(getTimeFormat({ time_format: '24h' })).toBe('24h')
  })

  it('treats any other value as 12h', () => {
    expect(getTimeFormat({ time_format: 'military' })).toBe('12h')
  })
})

describe('formatHourLabel', () => {
  it('renders midnight as 12 AM in 12h format', () => {
    expect(formatHourLabel(0, '12h')).toBe('12 AM')
  })

  it('renders noon as 12 PM in 12h format', () => {
    expect(formatHourLabel(12, '12h')).toBe('12 PM')
  })

  it('renders morning hours in 12h format', () => {
    expect(formatHourLabel(9, '12h')).toBe('9 AM')
  })

  it('renders afternoon hours in 12h format', () => {
    expect(formatHourLabel(18, '12h')).toBe('6 PM')
  })

  it('zero-pads and uses :00 in 24h format', () => {
    expect(formatHourLabel(0, '24h')).toBe('00:00')
    expect(formatHourLabel(9, '24h')).toBe('09:00')
    expect(formatHourLabel(18, '24h')).toBe('18:00')
  })
})

describe('formatHourLabelShort', () => {
  it('renders compact 12h labels', () => {
    expect(formatHourLabelShort(0, '12h')).toBe('12a')
    expect(formatHourLabelShort(9, '12h')).toBe('9a')
    expect(formatHourLabelShort(12, '12h')).toBe('12p')
    expect(formatHourLabelShort(18, '12h')).toBe('6p')
  })

  it('renders compact 24h labels', () => {
    expect(formatHourLabelShort(0, '24h')).toBe('00')
    expect(formatHourLabelShort(18, '24h')).toBe('18')
  })
})

describe('formatTime', () => {
  it('formats a Date in 12h format in the local timezone', () => {
    // 21:30Z is 15:30 in America/Chicago (CDT) on this date.
    expect(formatTime(new Date('2025-06-15T20:30:00Z'), '12h')).toBe('3:30 PM')
  })

  it('formats a Date in 24h format in the local timezone', () => {
    expect(formatTime(new Date('2025-06-15T20:30:00Z'), '24h')).toBe('15:30')
  })

  it('honours an explicit timezone', () => {
    expect(
      formatTime(new Date('2025-06-15T20:30:00Z'), '24h', 'UTC')
    ).toBe('20:30')
  })
})

describe('formatTimeString', () => {
  it('renders midnight as 12:00 AM', () => {
    expect(formatTimeString('00:00', '12h')).toBe('12:00 AM')
  })

  it('renders noon as 12:00 PM', () => {
    expect(formatTimeString('12:00', '12h')).toBe('12:00 PM')
  })

  it('renders 13:00 as 1:00 PM', () => {
    expect(formatTimeString('13:00', '12h')).toBe('1:00 PM')
  })

  it('zero-pads minutes in 12h format', () => {
    expect(formatTimeString('09:05', '12h')).toBe('9:05 AM')
  })

  it('zero-pads hours in 24h format', () => {
    expect(formatTimeString('9:05', '24h')).toBe('09:05')
  })
})

describe('generate5MinIntervals', () => {
  it('produces exactly 288 intervals (24h * 12 per hour)', () => {
    expect(generate5MinIntervals('12h')).toHaveLength(288)
  })

  it('starts at 00:00 and ends at 23:55', () => {
    const intervals = generate5MinIntervals('12h')
    expect(intervals[0].value).toBe('00:00')
    expect(intervals[intervals.length - 1].value).toBe('23:55')
  })

  it('labels midnight, noon and 1 PM in 12h format', () => {
    const intervals = generate5MinIntervals('12h')
    expect(intervals[0].label).toBe('12:00 AM')
    expect(intervals[144]).toEqual({ value: '12:00', label: '12:00 PM' })
    expect(intervals[156]).toEqual({ value: '13:00', label: '1:00 PM' })
  })

  it('labels in 24h format when asked', () => {
    const intervals = generate5MinIntervals('24h')
    expect(intervals[0].label).toBe('00:00')
    expect(intervals[156].label).toBe('13:00')
  })

  it('emits values in HH:MM form regardless of label format', () => {
    for (const i of generate5MinIntervals('24h')) {
      expect(i.value).toMatch(/^\d{2}:\d{2}$/)
    }
  })

  it('steps by exactly five minutes', () => {
    const intervals = generate5MinIntervals('12h')
    expect(intervals.slice(0, 4).map((i) => i.value)).toEqual([
      '00:00',
      '00:05',
      '00:10',
      '00:15',
    ])
  })
})

describe('addMinutesToTime', () => {
  it('adds minutes within the same hour', () => {
    expect(addMinutesToTime('09:00', 30)).toEqual({
      time: '09:30',
      crossesMidnight: false,
    })
  })

  it('adds minutes crossing an hour boundary', () => {
    expect(addMinutesToTime('09:45', 30)).toEqual({
      time: '10:15',
      crossesMidnight: false,
    })
  })

  it('detects midnight crossing', () => {
    expect(addMinutesToTime('23:30', 60)).toEqual({
      time: '00:30',
      crossesMidnight: true,
    })
  })

  it('handles adding 0 minutes', () => {
    expect(addMinutesToTime('14:00', 0)).toEqual({
      time: '14:00',
      crossesMidnight: false,
    })
  })

  it('handles adding a full day (1440 minutes)', () => {
    expect(addMinutesToTime('09:00', 1440)).toEqual({
      time: '09:00',
      crossesMidnight: true,
    })
  })

  it('treats exactly midnight as a crossing', () => {
    expect(addMinutesToTime('23:00', 60)).toEqual({
      time: '00:00',
      crossesMidnight: true,
    })
  })
})

describe('roundTo5Min', () => {
  it('rounds down when closer to the lower 5-minute mark', () => {
    expect(roundTo5Min('09:02')).toBe('09:00')
  })

  it('rounds up when closer to the upper 5-minute mark', () => {
    expect(roundTo5Min('09:03')).toBe('09:05')
  })

  it('leaves exact 5-minute values unchanged', () => {
    expect(roundTo5Min('09:15')).toBe('09:15')
  })

  it('rounds 58 minutes up to the next hour', () => {
    expect(roundTo5Min('09:58')).toBe('10:00')
  })

  it('wraps 23:58 around to 00:00', () => {
    expect(roundTo5Min('23:58')).toBe('00:00')
  })

  it('handles midnight correctly', () => {
    expect(roundTo5Min('00:00')).toBe('00:00')
  })

  it('always lands on a value generate5MinIntervals produced', () => {
    const valid = new Set(generate5MinIntervals('12h').map((i) => i.value))
    for (let h = 0; h < 24; h++) {
      for (let m = 0; m < 60; m++) {
        const input = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
        expect(valid.has(roundTo5Min(input))).toBe(true)
      }
    }
  })
})

describe('formatDateForInput', () => {
  it('formats an ISO timestamp in the local timezone', () => {
    expect(formatDateForInput('2025-03-15T15:00:00.000Z')).toBe('2025-03-15')
  })

  it('zero-pads single-digit months and days', () => {
    expect(formatDateForInput('2025-01-05T12:00:00.000Z')).toBe('2025-01-05')
  })

  it('rolls back to the previous day when the local offset crosses midnight', () => {
    // 02:00Z on Jan 5 is 20:00 on Jan 4 in America/Chicago.
    expect(formatDateForInput('2025-01-05T02:00:00.000Z')).toBe('2025-01-04')
  })
})

describe('formatTimeForInput', () => {
  it('formats an ISO timestamp as 24-hour HH:MM in the local timezone', () => {
    // 14:30Z is 09:30 CST on this date.
    expect(formatTimeForInput('2025-01-15T14:30:00.000Z')).toBe('08:30')
  })

  it('zero-pads single-digit hours and minutes', () => {
    // 05:03Z is 00:03 CST.
    expect(formatTimeForInput('2025-01-15T06:03:00.000Z')).toBe('00:03')
  })

  it('produces a value generate5MinIntervals can match after rounding', () => {
    const valid = new Set(generate5MinIntervals('24h').map((i) => i.value))
    expect(
      valid.has(roundTo5Min(formatTimeForInput('2025-03-15T09:07:00.000Z')))
    ).toBe(true)
  })
})

describe('formatDateDefault', () => {
  it('formats a Date using its local components', () => {
    expect(formatDateDefault(new Date(2025, 0, 5, 12, 0))).toBe('2025-01-05')
  })

  it('zero-pads months and days', () => {
    expect(formatDateDefault(new Date(2025, 8, 9, 0, 0))).toBe('2025-09-09')
  })

  it('round-trips with formatDateForInput', () => {
    const iso = '2025-07-04T18:00:00.000Z'
    expect(formatDateDefault(new Date(iso))).toBe(formatDateForInput(iso))
  })
})
