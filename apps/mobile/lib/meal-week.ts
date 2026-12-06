import { householdDateKey } from './dates'

/**
 * Week math for the meal planner.
 *
 * `meals.date` is a plain `YYYY-MM-DD` in the household timezone. The week grid
 * therefore has to be built from the household's calendar day, never from
 * `toISOString()` (UTC) or the device-local day. All arithmetic below is done
 * on calendar days (UTC-midnight anchors, which have no DST), not on `+24h`
 * instants, so DST transition weeks still yield seven consecutive keys.
 */

export type WeekStartsOn = 0 | 1 // 0 = Sunday, 1 = Monday

interface Ymd {
  y: number
  m: number // 1-12
  d: number
}

function parseKey(key: string): Ymd {
  const [y, m, d] = key.split('-').map(Number)
  return { y, m, d }
}

function anchor({ y, m, d }: Ymd): Date {
  return new Date(Date.UTC(y, m - 1, d))
}

function formatAnchor(date: Date): string {
  const y = date.getUTCFullYear().toString().padStart(4, '0')
  const m = (date.getUTCMonth() + 1).toString().padStart(2, '0')
  const d = date.getUTCDate().toString().padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** `key` shifted by a whole number of calendar days. */
export function addDaysToKey(key: string, days: number): string {
  const a = anchor(parseKey(key))
  a.setUTCDate(a.getUTCDate() + days)
  return formatAnchor(a)
}

/**
 * The first day of the week containing `now`, as seen from `tz`.
 *
 * @returns `YYYY-MM-DD` in the household timezone, or '' when `now` is invalid.
 */
export function weekStart(
  now: Date,
  tz: string | null | undefined,
  weekStartsOn: WeekStartsOn = 1
): string {
  const today = householdDateKey(now, tz)
  if (!today) return ''
  const dow = anchor(parseKey(today)).getUTCDay() // 0 = Sunday
  const back = (dow - weekStartsOn + 7) % 7
  return addDaysToKey(today, -back)
}

/**
 * Seven consecutive `YYYY-MM-DD` keys for the week `offsetWeeks` away from the
 * week containing `now` in `tz`.
 */
export function weekDateKeys(
  now: Date,
  tz: string | null | undefined,
  offsetWeeks = 0,
  weekStartsOn: WeekStartsOn = 1
): string[] {
  const start = weekStart(now, tz, weekStartsOn)
  if (!start) return []
  const first = addDaysToKey(start, offsetWeeks * 7)
  return Array.from({ length: 7 }, (_, i) => addDaysToKey(first, i))
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** `Mar 2` style label for a `YYYY-MM-DD` key. */
export function shortDateLabel(key: string): string {
  const { m, d } = parseKey(key)
  return `${MONTHS[m - 1]} ${d}`
}

/** `Mar 2 - Mar 8` label for a week's keys. */
export function weekRangeLabel(keys: readonly string[]): string {
  if (keys.length === 0) return ''
  return `${shortDateLabel(keys[0])} - ${shortDateLabel(keys[keys.length - 1])}`
}
