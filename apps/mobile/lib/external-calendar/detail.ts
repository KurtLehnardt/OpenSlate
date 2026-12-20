/** Wording for the read-only detail of a subscribed event. Pure. */
import type { ExternalCalendarEvent } from './convert'

export const EXTERNAL_DETAIL_NOTE = 'From a calendar you subscribe to. It cannot be edited here.'

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** 'Tuesday, December 1, 2026' from the date part of a wall-clock string. */
export function formatLongDate(wall: string): string {
  const [y, m, d] = wall.slice(0, 10).split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  return `${DAYS[date.getUTCDay()]}, ${MONTHS[m - 1]} ${d}, ${y}`
}

/**
 * The date and time lines. `formatHHmm` shows a 'HH:mm' per the 12/24-hour
 * setting. A multi-day event names both days; an all-day one says so.
 */
export function describeExternalWhen(
  e: Pick<ExternalCalendarEvent, 'start_time' | 'end_time' | 'all_day'>,
  formatHHmm: (hhmm: string) => string
): { date: string; time: string } {
  const startDate = e.start_time.slice(0, 10)
  const endDate = (e.end_time ?? e.start_time).slice(0, 10)
  const multiDay = endDate > startDate
  const date = multiDay ? `${formatLongDate(e.start_time)} to ${formatLongDate(endDate)}` : formatLongDate(e.start_time)
  if (e.all_day) return { date, time: 'All day' }
  const from = formatHHmm(e.start_time.slice(11, 16))
  if (!e.end_time || e.end_time === e.start_time) return { date, time: from }
  const to = formatHHmm(e.end_time.slice(11, 16))
  return { date, time: multiDay ? `${from} to ${formatLongDate(e.end_time)}, ${to}` : `${from} - ${to}` }
}
