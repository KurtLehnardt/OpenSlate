/**
 * The day in the link /calendar?day=YYYY-MM-DD (docs/specs/today-screen.md 4). Pure.
 */
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/
/** Years the calendar can lay out around: outside them a link is a mistake. */
const FIRST_YEAR = 1900
const LAST_YEAR = 2999

/** The day a ?day= value names, or null when it names none: missing, malformed, impossible or given twice. */
export function parseDayParam(value: unknown): string | null {
  const m = typeof value === 'string' ? DAY.exec(value) : null
  if (!m) return null
  const [key, year, month, day] = [m[0], Number(m[1]), Number(m[2]), Number(m[3])]
  if (year < FIRST_YEAR || year > LAST_YEAR) return null
  // 31 April and the like roll over into another month.
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? key : null
}

/**
 * The day `key` ('YYYY-MM-DD') as the calendar holds a day: a Date whose local fields name it. Midnight does not
 * exist on some clock-change days; the Date is then later on the same day.
 */
export function dayKeyDate(key: string): Date {
  const [year, month, day] = key.split('-').map(Number)
  return new Date(year, month - 1, day)
}
