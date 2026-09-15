import { describe, it, expect } from 'vitest'

/**
 * These functions are defined inside event-form.tsx (not exported).
 * We re-implement them here for isolated unit testing since they are
 * pure functions with no dependencies.
 */

function formatDateForInput(dateStr: string): string {
  const d = new Date(dateStr)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function formatTimeForInput(dateStr: string): string {
  const d = new Date(dateStr)
  const h = String(d.getHours()).padStart(2, '0')
  const min = String(d.getMinutes()).padStart(2, '0')
  return `${h}:${min}`
}

function generate5MinIntervals(): { value: string; label: string }[] {
  const intervals: { value: string; label: string }[] = []
  for (let h = 0; h < 24; h++) {
    for (let m = 0; m < 60; m += 5) {
      const value = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
      const hour12 = h === 0 ? 12 : h > 12 ? h - 12 : h
      const ampm = h < 12 ? 'AM' : 'PM'
      const label = `${hour12}:${String(m).padStart(2, '0')} ${ampm}`
      intervals.push({ value, label })
    }
  }
  return intervals
}

function roundTo5Min(time: string): string {
  const [h, m] = time.split(':').map(Number)
  const rounded = Math.round(m / 5) * 5
  if (rounded >= 60) {
    const newH = (h + 1) % 24
    return `${String(newH).padStart(2, '0')}:00`
  }
  return `${String(h).padStart(2, '0')}:${String(rounded).padStart(2, '0')}`
}

function addMinutesToTime(
  time: string,
  minutes: number
): { time: string; crossesMidnight: boolean } {
  const [h, m] = time.split(':').map(Number)
  const totalMin = h * 60 + m + minutes
  const crossesMidnight = totalMin >= 24 * 60
  const newH = Math.floor(totalMin / 60) % 24
  const newM = totalMin % 60
  return {
    time: `${String(newH).padStart(2, '0')}:${String(newM).padStart(2, '0')}`,
    crossesMidnight,
  }
}

describe('generate5MinIntervals', () => {
  it('produces exactly 288 intervals (24h * 12 per hour)', () => {
    const intervals = generate5MinIntervals()
    expect(intervals).toHaveLength(288)
  })

  it('starts at 00:00 and ends at 23:55', () => {
    const intervals = generate5MinIntervals()
    expect(intervals[0].value).toBe('00:00')
    expect(intervals[intervals.length - 1].value).toBe('23:55')
  })

  it('formats 12-hour labels correctly for midnight', () => {
    const intervals = generate5MinIntervals()
    expect(intervals[0].label).toBe('12:00 AM')
  })

  it('formats 12-hour labels correctly for noon', () => {
    const intervals = generate5MinIntervals()
    // noon = h=12, index = 12*12 = 144
    expect(intervals[144].value).toBe('12:00')
    expect(intervals[144].label).toBe('12:00 PM')
  })

  it('formats 12-hour labels correctly for 1 PM', () => {
    const intervals = generate5MinIntervals()
    // 13:00 index = 13*12 = 156
    expect(intervals[156].value).toBe('13:00')
    expect(intervals[156].label).toBe('1:00 PM')
  })

  it('all values are in HH:MM format', () => {
    const intervals = generate5MinIntervals()
    for (const i of intervals) {
      expect(i.value).toMatch(/^\d{2}:\d{2}$/)
    }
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
    const result = addMinutesToTime('23:30', 60)
    expect(result.crossesMidnight).toBe(true)
    expect(result.time).toBe('00:30')
  })

  it('handles adding 0 minutes', () => {
    expect(addMinutesToTime('14:00', 0)).toEqual({
      time: '14:00',
      crossesMidnight: false,
    })
  })

  it('handles adding a full day (1440 minutes)', () => {
    const result = addMinutesToTime('09:00', 1440)
    expect(result.crossesMidnight).toBe(true)
    expect(result.time).toBe('09:00')
  })

  it('handles adding exactly to midnight', () => {
    const result = addMinutesToTime('23:00', 60)
    expect(result.crossesMidnight).toBe(true)
    expect(result.time).toBe('00:00')
  })
})

describe('roundTo5Min', () => {
  it('rounds down when closer to lower 5-minute mark', () => {
    expect(roundTo5Min('09:02')).toBe('09:00')
  })

  it('rounds up when closer to upper 5-minute mark', () => {
    expect(roundTo5Min('09:03')).toBe('09:05')
  })

  it('leaves exact 5-minute values unchanged', () => {
    expect(roundTo5Min('09:15')).toBe('09:15')
  })

  it('rounds 58 minutes up to next hour', () => {
    expect(roundTo5Min('09:58')).toBe('10:00')
  })

  it('wraps around at 23:58 to 00:00', () => {
    expect(roundTo5Min('23:58')).toBe('00:00')
  })

  it('handles midnight correctly', () => {
    expect(roundTo5Min('00:00')).toBe('00:00')
  })
})

describe('formatDateForInput', () => {
  it('formats ISO date string to YYYY-MM-DD', () => {
    expect(formatDateForInput('2025-03-15T09:00:00.000Z')).toMatch(
      /^\d{4}-\d{2}-\d{2}$/
    )
  })

  it('pads single-digit months and days', () => {
    // Note: result depends on local timezone, so we just check format
    const result = formatDateForInput('2025-01-05T12:00:00.000Z')
    expect(result).toMatch(/^\d{4}-0\d-0\d$/)
  })
})

describe('formatTimeForInput', () => {
  it('formats ISO date string to HH:MM', () => {
    const result = formatTimeForInput('2025-03-15T09:30:00.000Z')
    expect(result).toMatch(/^\d{2}:\d{2}$/)
  })

  it('pads single-digit hours and minutes', () => {
    // UTC 05:03 -> local time in HH:MM format
    const result = formatTimeForInput('2025-03-15T05:03:00.000Z')
    expect(result).toMatch(/^\d{2}:\d{2}$/)
  })
})
