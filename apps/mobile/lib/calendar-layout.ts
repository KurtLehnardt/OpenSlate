/**
 * Pure calendar layout maths. No react-native import so it stays unit-testable
 * under plain node. Widths are in points.
 */

import { DEFAULT_MASTER_WIDTH, DETAIL_MIN_WIDTH, type Breakpoint } from './layout'

export const DAYS_PER_WEEK = 7

/** Cell width at which a month cell shows title chips instead of dots. */
export const CHIP_MIN_CELL_WIDTH = 100

/** Most title chips (or dots) shown in one month cell before "+N". */
export const MAX_CELL_EVENTS = 3

/** Smallest font size used by calendar text at medium and expanded widths. */
export const MIN_LARGE_FONT = 11

/** Month cell height used on phones, before multi-day bar lanes are added. */
export const DOT_CELL_MIN_HEIGHT = 56

/** One title chip row in a month cell: 16pt chip plus a 2pt gap. */
export const CHIP_ROW_HEIGHT = 18

/** Day number plus top padding above the chips. */
const CHIP_CELL_HEADER = 24

/** Room for the "+N" overflow line under the chips. */
const CHIP_CELL_FOOTER = 14

export type MonthCellMode = 'chips' | 'dots'

/**
 * Width of one day column when `width` is shared by `days` columns and a
 * fixed gutter (time labels, or horizontal padding). Never negative.
 */
export function dayColumnWidth(width: number, gutter: number, days = DAYS_PER_WEEK): number {
  if (days < 1) return 0
  return Math.max(0, (width - gutter) / days)
}

/** Title chips when the cell is wide enough to read a title, dots otherwise. */
export function monthCellMode(cellWidth: number): MonthCellMode {
  return cellWidth >= CHIP_MIN_CELL_WIDTH ? 'chips' : 'dots'
}

/** Minimum height of a month row for the given cell mode and bar lane area. */
export function monthRowMinHeight(mode: MonthCellMode, barAreaHeight = 0): number {
  if (mode === 'chips') {
    return CHIP_CELL_HEADER + barAreaHeight + MAX_CELL_EVENTS * CHIP_ROW_HEIGHT + CHIP_CELL_FOOTER
  }
  return DOT_CELL_MIN_HEIGHT + barAreaHeight
}

/**
 * Height of each month row. With `fill`, the rows share `availableHeight`
 * equally (rounded down so they never overflow), but never drop below
 * `minHeight`. Without `fill`, or before the area is measured, rows use
 * `minHeight`.
 */
export function monthRowHeight(
  availableHeight: number,
  rowCount: number,
  minHeight: number,
  fill: boolean,
): number {
  if (!fill || rowCount < 1 || !(availableHeight > 0)) return minHeight
  return Math.max(minHeight, Math.floor(availableHeight / rowCount))
}

/** Font size with an 11pt floor at medium and expanded; unchanged on compact. */
export function calendarFontSize(size: number, bp: Breakpoint): number {
  return bp === 'compact' ? size : Math.max(size, MIN_LARGE_FONT)
}

/**
 * Master (month grid) width for the expanded calendar TwoPane: everything
 * except the minimum detail pane (plus 1pt for the hairline divider), so the
 * grid gets as much room as TwoPane allows and the pair still splits.
 */
export function monthMasterWidth(containerWidth: number): number {
  return Math.max(DEFAULT_MASTER_WIDTH, Math.floor(containerWidth - DETAIL_MIN_WIDTH - 1))
}
