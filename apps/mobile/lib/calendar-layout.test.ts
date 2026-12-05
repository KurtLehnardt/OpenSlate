import { describe, expect, it } from 'vitest'
import {
  calendarFontSize,
  CHIP_ROW_HEIGHT,
  dayColumnWidth,
  dayQueryRange,
  DOT_CELL_MIN_HEIGHT,
  eventsOnDay,
  FLOATING_BUTTON_CLEARANCE,
  MAX_CELL_EVENTS,
  monthCellMode,
  monthMasterWidth,
  monthQueryRange,
  monthRowHeight,
  monthRowMinHeight,
  rangeCovers,
  selectedDayQueryRange,
} from './calendar-layout'
import { isSplit } from './layout'

describe('dayColumnWidth', () => {
  it('splits 1024pt with a 50pt time gutter into 139.1pt columns', () => {
    expect(dayColumnWidth(1024, 50)).toBeCloseTo(139.1, 1)
  })

  it('handles a 16pt padded month grid on a 375pt phone', () => {
    expect(dayColumnWidth(375, 16)).toBeCloseTo(51.29, 2)
  })

  it('handles a single day column', () => {
    expect(dayColumnWidth(768, 56, 1)).toBe(712)
  })

  it('never returns a negative width', () => {
    expect(dayColumnWidth(30, 50)).toBe(0)
    expect(dayColumnWidth(500, 0, 0)).toBe(0)
  })
})

describe('monthCellMode', () => {
  it.each([
    [80, 'dots'],
    [99.9, 'dots'],
    [100, 'chips'],
    [140, 'chips'],
  ])('%dpt -> %s', (w, mode) => {
    expect(monthCellMode(w)).toBe(mode)
  })
})

describe('monthRowMinHeight', () => {
  it('keeps the phone dot height', () => {
    expect(monthRowMinHeight('dots')).toBe(DOT_CELL_MIN_HEIGHT)
    expect(monthRowMinHeight('dots', 32)).toBe(DOT_CELL_MIN_HEIGHT + 32)
  })

  it('reserves room for every chip in chip mode', () => {
    const base = monthRowMinHeight('chips')
    expect(base).toBeGreaterThanOrEqual(MAX_CELL_EVENTS * CHIP_ROW_HEIGHT)
    expect(monthRowMinHeight('chips', 32)).toBe(base + 32)
  })
})

describe('monthRowHeight', () => {
  it('fills the available height across rows', () => {
    expect(monthRowHeight(700, 5, 56, true)).toBe(140)
    expect(monthRowHeight(701, 6, 56, true)).toBe(116)
  })

  it('never goes below the minimum height', () => {
    expect(monthRowHeight(200, 6, 56, true)).toBe(56)
  })

  it('uses the minimum when not filling or not measured', () => {
    expect(monthRowHeight(700, 5, 56, false)).toBe(56)
    expect(monthRowHeight(0, 5, 56, true)).toBe(56)
    expect(monthRowHeight(700, 0, 56, true)).toBe(56)
  })
})

describe('calendarFontSize', () => {
  it('keeps small fonts on compact', () => {
    expect(calendarFontSize(9, 'compact')).toBe(9)
  })

  it('floors fonts at 11pt on medium and expanded', () => {
    expect(calendarFontSize(9, 'medium')).toBe(11)
    expect(calendarFontSize(10, 'expanded')).toBe(11)
    expect(calendarFontSize(13, 'expanded')).toBe(13)
  })
})

describe('monthMasterWidth', () => {
  it.each([900, 1024, 1180, 1366])('leaves a split-sized detail pane at %dpt', (w) => {
    const master = monthMasterWidth(w)
    expect(isSplit(w, master)).toBe(true)
    expect(w - master - 1).toBeGreaterThanOrEqual(480)
  })

  it('gives the grid the rest of a 1024pt iPad', () => {
    expect(monthMasterWidth(1024)).toBe(543)
  })

  it('never goes below the default master width', () => {
    expect(monthMasterWidth(600)).toBe(340)
  })
})

describe('monthQueryRange', () => {
  it('covers the month plus a 7-day buffer either side', () => {
    const r = monthQueryRange(new Date(2026, 0, 15))
    expect(new Date(r.start)).toEqual(new Date(2025, 11, 25))
    expect(new Date(r.end)).toEqual(new Date(2026, 1, 7))
  })

  it('does not depend on the day within the month', () => {
    expect(monthQueryRange(new Date(2026, 5, 1))).toEqual(monthQueryRange(new Date(2026, 5, 30)))
  })
})

describe('selectedDayQueryRange', () => {
  const june = monthQueryRange(new Date(2026, 5, 1))

  it('is null when the browsed month already covers the selected day', () => {
    expect(selectedDayQueryRange(new Date(2026, 5, 15), june)).toBeNull()
    // Overflow days inside the 7-day buffer are covered too.
    expect(selectedDayQueryRange(new Date(2026, 4, 28), june)).toBeNull()
  })

  it('returns a padded one-day range when the selected day is outside the month', () => {
    const selected = new Date(2025, 5, 15)
    const r = selectedDayQueryRange(selected, june)
    expect(r).toEqual(dayQueryRange(selected))
    expect(new Date(r!.start)).toEqual(new Date(2025, 5, 14))
    expect(new Date(r!.end)).toEqual(new Date(2025, 5, 17))
  })

  it('never widens the month range: browsing 12 months away still fetches one month plus one day', () => {
    const today = new Date(2026, 0, 10)
    for (let delta = 0; delta <= 12; delta++) {
      const month = monthQueryRange(new Date(2026, delta, 1))
      const spanDays = (Date.parse(month.end) - Date.parse(month.start)) / 86_400_000
      expect(spanDays).toBeLessThanOrEqual(31 + 14 + 1)
      const day = selectedDayQueryRange(today, month)
      if (day) {
        expect((Date.parse(day.end) - Date.parse(day.start)) / 86_400_000).toBeCloseTo(3, 0)
      }
    }
  })
})

describe('rangeCovers', () => {
  it('is inclusive at both ends', () => {
    const r = { start: '2026-01-01T00:00:00.000Z', end: '2026-02-01T00:00:00.000Z' }
    expect(rangeCovers(r, r)).toBe(true)
    expect(rangeCovers(r, { start: '2025-12-31T23:59:59.000Z', end: r.end })).toBe(false)
  })
})

describe('eventsOnDay', () => {
  const day = new Date(2026, 2, 10)
  const iso = (d: number, h: number) => new Date(2026, 2, d, h).toISOString()

  it('keeps timed events that start on the day and drops other days', () => {
    const events = [
      { id: 'a', start_time: iso(10, 9), end_time: iso(10, 10) },
      { id: 'b', start_time: iso(11, 9), end_time: iso(11, 10) },
      { id: 'c', start_time: iso(9, 9) },
    ]
    expect(eventsOnDay(events, day).map((e) => e.id)).toEqual(['a'])
  })

  it('includes the middle and last days of a multi-day event', () => {
    const trip = { id: 'trip', start_time: iso(8, 12), end_time: iso(12, 12) }
    expect(eventsOnDay([trip], new Date(2026, 2, 8))).toHaveLength(1)
    expect(eventsOnDay([trip], day)).toHaveLength(1)
    expect(eventsOnDay([trip], new Date(2026, 2, 12))).toHaveLength(1)
    expect(eventsOnDay([trip], new Date(2026, 2, 13))).toHaveLength(0)
  })

  it('treats an end before the start as a point event', () => {
    expect(eventsOnDay([{ start_time: iso(10, 9), end_time: iso(1, 9) }], day)).toHaveLength(1)
  })

  it('skips unparseable start times', () => {
    expect(eventsOnDay([{ start_time: 'nope' }], day)).toHaveLength(0)
  })

  it('assigns the day in household time, not device time', () => {
    // 03:30Z on Mar 11 is 20:30 on Mar 10 in Los Angeles (PDT, UTC-7).
    const evening = { start_time: '2026-03-11T03:30:00Z' }
    expect(eventsOnDay([evening], new Date(2026, 2, 10), 'America/Los_Angeles')).toHaveLength(1)
    expect(eventsOnDay([evening], new Date(2026, 2, 11), 'America/Los_Angeles')).toHaveLength(0)
    // 03:30Z on Mar 11 is 12:30 on Mar 11 in Tokyo.
    expect(eventsOnDay([evening], new Date(2026, 2, 11), 'Asia/Tokyo')).toHaveLength(1)
  })

  it('falls back to device time for an invalid timezone', () => {
    const e = { start_time: iso(10, 9) }
    expect(eventsOnDay([e], day, 'Not/AZone')).toHaveLength(1)
  })
})

describe('FLOATING_BUTTON_CLEARANCE', () => {
  it('clears a 56pt floating button plus a 16pt margin', () => {
    expect(FLOATING_BUTTON_CLEARANCE).toBeGreaterThanOrEqual(56 + 16)
  })
})
