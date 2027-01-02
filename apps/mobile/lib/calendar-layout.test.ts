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
  localDayStart,
  monthQueryRange,
  weekQueryRange,
  monthRowHeight,
  monthRowMinHeight,
  rangeCovers,
  selectedDayQueryRange,
  timeTextWidth,
  weekTimeLines,
  wrappedLines,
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

describe('weekQueryRange', () => {
  it('covers all seven days: Sunday 00:00 up to (excluding) the next Sunday 00:00', () => {
    expect(weekQueryRange(new Date(2026, 2, 8))).toEqual({ start: '2026-03-08T00:00:00', end: '2026-03-15T00:00:00' })
  })

  it('includes a Saturday evening event (end is exclusive, so +7 days)', () => {
    const r = weekQueryRange(new Date(2026, 10, 1))
    const saturdayEvening = '2026-11-07T19:00:00'
    expect(saturdayEvening >= r.start && saturdayEvening < r.end).toBe(true)
  })
})

describe('localDayStart', () => {
  it('uses the displayed date fields, never the UTC date', () => {
    expect(localDayStart(new Date(2026, 0, 1, 23, 30))).toBe('2026-01-01T00:00:00')
    expect(localDayStart(new Date(2026, 0, 1, 0, 30))).toBe('2026-01-01T00:00:00')
  })
})

describe('selectedDayQueryRange', () => {
  const june = monthQueryRange(new Date(2026, 5, 1))

  it('is null when the browsed month already covers the selected day', () => {
    expect(selectedDayQueryRange(new Date(2026, 5, 15), june)).toBeNull()
    expect(selectedDayQueryRange(new Date(2026, 5, 1), june)).toBeNull()
    // Leading overflow days need their own 7-day look-back, which the month
    // query only provides from the 1st onwards.
    expect(selectedDayQueryRange(new Date(2026, 4, 28), june)).not.toBeNull()
  })

  it('returns a padded one-day range when the selected day is outside the month', () => {
    const selected = new Date(2025, 5, 15)
    const r = selectedDayQueryRange(selected, june)
    expect(r).toEqual(dayQueryRange(selected))
    expect(new Date(r!.start)).toEqual(new Date(2025, 5, 8))
    expect(new Date(r!.end)).toEqual(new Date(2025, 5, 17))
  })

  it('never widens the month range: browsing 12 months away still fetches one month plus one padded day', () => {
    const today = new Date(2026, 0, 10)
    for (let delta = 0; delta <= 12; delta++) {
      const month = monthQueryRange(new Date(2026, delta, 1))
      const spanDays = (Date.parse(month.end) - Date.parse(month.start)) / 86_400_000
      expect(spanDays).toBeLessThanOrEqual(31 + 14 + 1)
      const day = selectedDayQueryRange(today, month)
      if (day) {
        expect((Date.parse(day.end) - Date.parse(day.start)) / 86_400_000).toBeCloseTo(9, 0)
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

describe('multi-day events in the selected-day pane', () => {
  const selected = new Date(2026, 2, 31)
  const range = dayQueryRange(selected)
  const inRange = (iso: string) => Date.parse(iso) >= Date.parse(range.start) && Date.parse(iso) <= Date.parse(range.end)
  const trip = { id: 'trip', start_time: new Date(2026, 2, 25, 9).toISOString(), end_time: new Date(2026, 3, 5, 17).toISOString() }
  const past = { id: 'past', start_time: new Date(2026, 2, 18, 9).toISOString(), end_time: new Date(2026, 2, 20, 17).toISOString() }

  it('fetches a trip that started Mar 25 when Mar 31 is selected, and shows it', () => {
    expect(inRange(trip.start_time)).toBe(true)
    expect(eventsOnDay([trip], selected).map((e) => e.id)).toEqual(['trip'])
  })

  it('does not show an event that ended Mar 20', () => {
    expect(eventsOnDay([trip, past], selected).map((e) => e.id)).toEqual(['trip'])
  })

  it('still fetches the trip when the month query is far away (May)', () => {
    const may = monthQueryRange(new Date(2026, 4, 1))
    const day = selectedDayQueryRange(selected, may)
    expect(day).not.toBeNull()
    expect(Date.parse(trip.start_time)).toBeGreaterThanOrEqual(Date.parse(day!.start))
  })
})

describe('the time in a week view block', () => {
  /** An hour is 60pt; a column of a 13-inch iPad is about 126pt, of an iPad 768pt wide about 102pt. */
  const block = (width: number, minutes: number, scale = 1) =>
    ({ width: width - 2, height: Math.round(minutes * (scale > 1 ? scale : 1)), fontSize: 11, scale })

  it('is one line where the column holds it', () => {
    expect(weekTimeLines('8:00 to 9:00 AM', block(126, 60))).toBe(1)
    expect(weekTimeLines('10:00 to 10:45 AM', block(126, 45))).toBe(1)
  })

  it('wraps to two lines where it is longer than the column and the block is tall enough', () => {
    expect(weekTimeLines('10:30 AM to 12:00 PM', block(126, 90))).toBe(2)
    expect(weekTimeLines('11:00 AM to 12:00 PM', block(102, 60))).toBe(2)
  })

  it('is left out where it could only be cut', () => {
    // A 45-minute block has room for one line only.
    expect(weekTimeLines('10:00 to 10:45 AM', block(102, 45))).toBe(0)
    // Two events side by side: "11:00" alone is wider than the block.
    expect(weekTimeLines('11:00 to 11:45 AM', block(40, 45))).toBe(0)
    // Too short for any line under the title.
    expect(weekTimeLines('9:00 to 9:15 AM', block(126, 20))).toBe(0)
    // Extra large text on a narrow column would need three lines.
    expect(weekTimeLines('11:00 AM to 12:00 PM', block(94, 120, 1.5))).toBe(0)
  })

  it('counts lines at word breaks, and none when a word does not fit', () => {
    expect(wrappedLines('16:00 to 17:30', 200, 11)).toBe(1)
    expect(wrappedLines('16:00 to 17:30', 60, 11)).toBe(2)
    expect(wrappedLines('16:00 to 17:30', 20, 11)).toBe(0)
    expect(timeTextWidth('10:00', 10)).toBeCloseTo(28.9)
  })

  it('does not estimate a time narrower than the system font draws it, as nothing may have to shrink', () => {
    // Widths of the system font at 11pt, measured with AppKit.
    const measured = { '4444': 28.58, '00:00': 31.31, '8:00': 24.41, AM: 17.16, PM: 16.74, 'p.m.': 22.97, '8:00 to 9:00\u00a0AM': 85.97 }
    for (const [text, width] of Object.entries(measured)) expect(timeTextWidth(text, 11)).toBeGreaterThanOrEqual(width)
  })
})

describe('FLOATING_BUTTON_CLEARANCE', () => {
  it('clears the floating button (24pt bottom + 56pt tall) plus a 16pt gap', () => {
    expect(FLOATING_BUTTON_CLEARANCE).toBe(24 + 56 + 16)
  })
})
