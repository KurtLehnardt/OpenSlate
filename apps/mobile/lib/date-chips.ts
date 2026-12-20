/**
 * Pure helpers for the date chip strip (components/ui/DateChipStrip.tsx): the
 * run of consecutive days to offer and the chip label. Dates are 'YYYY-MM-DD'
 * keys and the arithmetic is UTC, so DST and the device zone cannot shift a day.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** The key `days` after `key` (negative goes back). */
function shift(key: string, days: number): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days))
}

/** `count` consecutive date keys starting `daysBefore` days before `anchor`. */
export function dateChipKeys(anchor: string, daysBefore: number, count: number): string[] {
  return Array.from({ length: count }, (_, i) => shift(anchor, i - daysBefore).toISOString().slice(0, 10))
}

/** "Sun, Dec 13, 2026" (the format the event form shows). */
export function formatChipDate(key: string): string {
  const d = shift(key, 0)
  return `${DAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`
}
