/**
 * Wall-clock time strings: 'YYYY-MM-DDTHH:mm:ss' in the device's local time,
 * with no offset, no 'Z' and no milliseconds.
 *
 * This is how events are stored (events.start_time / end_time /
 * original_start, exdates, and the bounds of events.listRange), both in
 * openslate.db, where a CHECK enforces the shape, and in the old Postgres
 * schema. Everything else (created_at, completed_at, ...) is UTC ISO-8601 with
 * a 'Z' (`toIsoUtc`).
 *
 * Never build a wall-clock string with `Date#toISOString()`: that is UTC and
 * shifts the time by the device's offset.
 */

const WALL_CLOCK_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/

const pad = (n: number, width = 2) => String(n).padStart(width, '0')

function invalid(value: unknown, what = 'value'): Error {
  return new Error(
    `${what} must be a wall-clock string 'YYYY-MM-DDTHH:mm:ss' (local time, no offset, no Z, no millis); ` +
      `got ${JSON.stringify(value)}. Build it with toWallClock() from lib/wallclock.`
  )
}

/** Format a Date as local wall-clock time. Throws on an invalid Date. */
export function toWallClock(date: Date): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) throw invalid(date, 'toWallClock date')
  return (
    `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  )
}

/**
 * True for a well-formed wall-clock string naming a real calendar date and a
 * time of day 00:00:00-23:59:59. A local time skipped by a DST jump is still
 * valid here: it is a legitimate stored value, `parseWallClock` normalises it.
 */
export function isWallClock(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const m = WALL_CLOCK_RE.exec(value)
  if (!m) return false
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number)
  if (mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || s > 59) return false
  // Days in month, computed in UTC so DST cannot interfere.
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate()
}

/**
 * Throw a clear error unless `value` is a wall-clock string. Repositories call
 * this on every wall-clock argument (event times, exdates, range bounds)
 * before touching SQL. `field` names the argument in the message.
 */
export function assertWallClock(value: unknown, field = 'value'): asserts value is string {
  if (!isWallClock(value)) throw invalid(value, field)
}

/**
 * Parse a wall-clock string as local time. Throws on a malformed string. A
 * time skipped by a spring-forward DST jump resolves the way `Date` does
 * (moved forward by the jump); an ambiguous fall-back time resolves to its
 * first occurrence.
 */
export function parseWallClock(value: string): Date {
  assertWallClock(value, 'parseWallClock value')
  const [y, mo, d, h, mi, s] = WALL_CLOCK_RE.exec(value)!.slice(1).map(Number)
  const date = new Date(y, mo - 1, d, h, mi, s, 0)
  if (y < 100) date.setFullYear(y, mo - 1, d) // Date reads years 0-99 as 1900-1999
  return date
}

/** UTC ISO-8601 with millis and 'Z' -- the format of every non-event timestamp. */
export function toIsoUtc(date: Date): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) throw new Error('toIsoUtc: invalid Date')
  return date.toISOString()
}
