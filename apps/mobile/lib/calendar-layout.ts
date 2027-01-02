/**
 * Pure calendar layout maths. No react-native import so it stays unit-testable
 * under plain node. Widths are in points.
 */

import { formatDateForInput, toHouseholdTime } from '@skylite/shared'
import { DEFAULT_MASTER_WIDTH, DETAIL_MIN_WIDTH, type Breakpoint } from './layout'
import { parseWallClock } from './wallclock'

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

/**
 * Space kept clear under the month grid at medium and expanded, where rows
 * fill the height: the floating button (24pt from the bottom, 56pt tall, so
 * 80pt) plus a 16pt gap.
 */
export const FLOATING_BUTTON_CLEARANCE = 96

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
 * Advance widths of the system font as parts of the font size: not below the measured width of digits, "to" and AM
 * or PM at 11pt and larger, so a line counted here fits without being made smaller.
 */
const ADVANCE: Record<string, number> = { ':': 0.29, ' ': 0.28, '\u00a0': 0.28, '.': 0.29, t: 0.38, o: 0.58, A: 0.69, P: 0.65, M: 0.88, m: 0.89 }
const DIGIT_ADVANCE = 0.65
const OTHER_ADVANCE = 0.62

/** About how wide `text` is in points. */
export function timeTextWidth(text: string, fontSize: number): number {
  let width = 0
  for (const char of text) width += /\d/.test(char) ? DIGIT_ADVANCE : (ADVANCE[char] ?? OTHER_ADVANCE)
  return width * fontSize
}

/** Lines `text` takes in `width` points when it breaks at spaces; 0 when one of its words does not fit a line. */
export function wrappedLines(text: string, width: number, fontSize: number): number {
  let lines = 1
  let line = ''
  // At ordinary spaces only: a no-break space holds its two sides together.
  for (const word of text.split(' ')) {
    if (timeTextWidth(word, fontSize) > width) return 0
    const longer = line ? `${line} ${word}` : word
    if (timeTextWidth(longer, fontSize) <= width) line = longer
    else {
      lines += 1
      line = word
    }
  }
  return lines
}

/** A week block's left stripe and padding, which its text does not get. */
const BLOCK_SIDES = 11
/** A week block's padding above and below, and the gap over the time. */
const BLOCK_ENDS = 9
const BLOCK_TITLE_FONT = 11
const LINE_HEIGHT = 1.2

/**
 * Lines for the time under the title of a week view block: 1 or 2, or 0 when the whole time does not fit. A time
 * that is cut short says less than none, and the block's place in the grid already shows it.
 * `scale` is how much larger the text is drawn (the text size setting times Dynamic Type).
 */
export function weekTimeLines(
  text: string,
  block: { width: number; height: number; fontSize: number; scale: number },
): 0 | 1 | 2 {
  const font = block.fontSize * block.scale
  const needed = wrappedLines(text, block.width - BLOCK_SIDES, font)
  const room = Math.floor(
    (block.height - BLOCK_ENDS - BLOCK_TITLE_FONT * block.scale * LINE_HEIGHT) / (font * LINE_HEIGHT),
  )
  if (needed === 0 || needed > room || needed > 2) return 0
  return needed === 1 ? 1 : 2
}

/**
 * Master (month grid) width for the expanded calendar TwoPane: everything
 * except the minimum detail pane (plus 1pt for the hairline divider), so the
 * grid gets as much room as TwoPane allows and the pair still splits.
 */
export function monthMasterWidth(containerWidth: number): number {
  return Math.max(DEFAULT_MASTER_WIDTH, Math.floor(containerWidth - DETAIL_MIN_WIDTH - 1))
}

/** An ISO date range passed to the events query. */
export interface DateRange {
  start: string
  end: string
}

/**
 * Midnight of `date`'s calendar day as a wall-clock string
 * ('YYYY-MM-DDT00:00:00'), built from the date fields the calendar shows.
 * Events query ranges use these (end exclusive), matching how the views read
 * stored event times; never Date#toISOString(), which shifts the day by the
 * device's UTC offset.
 */
export function localDayStart(date: Date): string {
  return `${formatDateForInput(date)}T00:00:00`
}

/**
 * Events query range for the browsed month: the month plus a 7-day buffer on
 * each side for the leading and trailing overflow days.
 */
export function monthQueryRange(month: Date): DateRange {
  const year = month.getFullYear()
  const m = month.getMonth()
  const start = new Date(year, m, 1)
  start.setDate(start.getDate() - 7)
  const end = new Date(year, m + 1, 0)
  end.setDate(end.getDate() + 7)
  return { start: localDayStart(start), end: localDayStart(end) }
}

/**
 * Query ranges of the months before and after `month`, exactly as
 * monthQueryRange gives them when the person moves there, so prefetching them
 * fills the cache entries the month view then reads.
 */
export function adjacentMonthQueryRanges(month: Date): [previous: DateRange, next: DateRange] {
  const year = month.getFullYear()
  const m = month.getMonth()
  return [monthQueryRange(new Date(year, m - 1, 1)), monthQueryRange(new Date(year, m + 1, 1))]
}

/** A wall-clock query range (household zone) as the instants EventKit takes; null when it cannot be read. */
export function wallClockRange(range: DateRange, tz: string): { start: Date; end: Date } | null {
  try {
    return { start: parseWallClock(range.start, tz), end: parseWallClock(range.end, tz) }
  } catch {
    return null
  }
}

/** Events query range for the week starting `weekStart`: all seven days, end exclusive. */
export function weekQueryRange(weekStart: Date): DateRange {
  const start = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate())
  const end = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + DAYS_PER_WEEK)
  return { start: localDayStart(start), end: localDayStart(end) }
}

/**
 * Events query range for a single day. The end is padded by one day (and the
 * start by one day, within the buffer below) so the household-timezone filter
 * still sees events whose stored instant falls on a neighbouring device-local
 * day. The start is padded back by 7 days, the same buffer the month query
 * uses, because the query matches on `start_time`: multi-day events that began
 * earlier but still overlap the day would otherwise be dropped.
 */
export function dayQueryRange(day: Date): DateRange {
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate() - 7)
  const end = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 2)
  return { start: localDayStart(start), end: localDayStart(end) }
}

/** True when `inner` lies entirely within `outer`. */
export function rangeCovers(outer: DateRange, inner: DateRange): boolean {
  return Date.parse(inner.start) >= Date.parse(outer.start) && Date.parse(inner.end) <= Date.parse(outer.end)
}

/**
 * Range of the extra one-day query the split month view needs for its
 * schedule pane, or null when the selected day is already covered by the
 * month query (the pane then filters the month's events). Keeping the month
 * query fixed to the browsed month means browsing far from the selected day
 * never widens it.
 */
export function selectedDayQueryRange(selectedDate: Date, monthRange: DateRange): DateRange | null {
  const day = dayQueryRange(selectedDate)
  return rangeCovers(monthRange, day) ? null : day
}

/**
 * Re-express a stored instant as wall-clock time in the household's timezone,
 * the same conversion the month grid uses. Falls back to the device's local
 * time when there is no timezone or it is invalid.
 */
export function toHouseholdDate(iso: string, householdTimezone?: string): Date {
  const d = new Date(iso)
  if (!householdTimezone || Number.isNaN(d.getTime())) return d
  try {
    return toHouseholdTime(d, householdTimezone)
  } catch {
    return d
  }
}

/**
 * Events that overlap the calendar day `day` (whose local fields name the
 * day) in household time, including the middle days of multi-day events.
 * Order is preserved.
 */
export function eventsOnDay<T extends { start_time: string; end_time?: string }>(
  events: T[],
  day: Date,
  householdTimezone?: string,
): T[] {
  const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate())
  const dayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59)
  return events.filter((event) => {
    const start = toHouseholdDate(event.start_time, householdTimezone)
    if (Number.isNaN(start.getTime())) return false
    let end = event.end_time ? toHouseholdDate(event.end_time, householdTimezone) : start
    if (Number.isNaN(end.getTime()) || end < start) end = start
    return start <= dayEnd && end >= dayStart
  })
}

/*
 * With a larger text size (#255) a month cell cannot just grow: the grid does
 * not scroll. The rows keep sharing the screen, fewer events fit in each, and
 * "+N" counts what is left out. These are used only then; at the normal size
 * the grid is laid out as above.
 */

/** Line box of the 14pt day number, and the parts of a cell around the events, at the normal size. */
export const DAY_NUMBER_LINE = 17
export const CHIP_HEIGHT = 16
export const CHIP_CELL_HEADER_HEIGHT = CHIP_CELL_HEADER
export const CHIP_CELL_FOOTER_HEIGHT = CHIP_CELL_FOOTER

export interface CellParts {
  /** Day number and the cell's padding. */
  header: number
  /** One multi-day bar lane. */
  lane: number
  /** One title chip, or the row of dots, with its gap. */
  item: number
  /** The "+N" line. */
  footer: number
}

/**
 * Row height and bar lanes of a month at a larger text size. Rows take their
 * share of `availableHeight` (with `fill`), or what they would need but no more
 * than their share (phones). Never less than the day number, one bar or event
 * and "+N": below that the grid is cut at the bottom rather than a line in half.
 */
export function monthFitRows(
  availableHeight: number,
  rowCount: number,
  parts: CellParts,
  laneCount: number,
  chips: boolean,
  fill: boolean,
): { rowHeight: number; lanes: number } {
  const { header, lane, item, footer } = parts
  const least = header + Math.max(item, laneCount > 0 ? lane : 0) + footer
  const wanted = header + laneCount * lane + (chips ? MAX_CELL_EVENTS : 1) * item + footer
  const share = rowCount > 0 && availableHeight > 0 ? Math.floor(availableHeight / rowCount) : null
  const rowHeight = Math.max(least, share === null ? wanted : fill ? share : Math.min(share, wanted))
  const lanes = Math.min(laneCount, Math.max(0, Math.floor((rowHeight - header - footer) / lane)))
  return { rowHeight, lanes }
}

/**
 * How many of a day's single events a cell shows in `room` points (under the
 * day number and the bar lanes), and the number behind "+N". `hiddenBars`:
 * multi-day events of the day that have no bar.
 */
export function monthCellEvents(
  room: number,
  parts: Pick<CellParts, 'item' | 'footer'>,
  chips: boolean,
  singles: number,
  hiddenBars: number,
): { shown: number; more: number } {
  const capacity = (height: number) =>
    height < parts.item ? 0 : chips ? Math.min(MAX_CELL_EVENTS, Math.floor(height / parts.item)) : MAX_CELL_EVENTS
  if (hiddenBars === 0 && capacity(room) >= singles) return { shown: singles, more: 0 }
  const shown = Math.min(singles, capacity(room - parts.footer))
  return { shown, more: singles - shown + hiddenBars }
}
