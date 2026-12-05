import { describe, expect, it } from 'vitest'
import {
  calendarFontSize,
  CHIP_ROW_HEIGHT,
  dayColumnWidth,
  DOT_CELL_MIN_HEIGHT,
  MAX_CELL_EVENTS,
  monthCellMode,
  monthMasterWidth,
  monthRowHeight,
  monthRowMinHeight,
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
