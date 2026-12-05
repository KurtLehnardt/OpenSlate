/**
 * Wall-clock time strings: 'YYYY-MM-DDTHH:mm:ss', with no offset, no 'Z' and
 * no milliseconds.
 *
 * This is how events are stored (events.start_time / end_time /
 * original_start, exdates, and the bounds of events.listRange), both in
 * openslate.db, where a CHECK enforces the shape, and in the old Postgres
 * schema. Everything else (created_at, completed_at, ...) is UTC ISO-8601 with
 * a 'Z' (`toIsoUtc`).
 *
 * TIMEZONE RULE: the HOUSEHOLD timezone (households.timezone, an IANA name
 * such as 'America/Denver') is the only zone user-visible schedule data is
 * read or written in. It applies to:
 *   - events.start_time, end_time and original_start (and exdates and the
 *     bounds of events.listRange);
 *   - meals.date;
 *   - household sleep_start / sleep_end;
 *   - notification digest time and quiet hours;
 *   - day boundaries for completionsSinceIso and uncomplete (what "today"
 *     means for task completions).
 * `tz` is a REQUIRED argument of toWallClock / parseWallClock: there is no
 * silent device-zone default, because a device that travels (or a second
 * household member in another zone) would shift every stored time. Pass
 * households.timezone at every call site: screens, hooks and notification
 * scheduling. When `tz` equals deviceTimeZone() the helpers use the Date
 * getters and skip Intl entirely (the common case, and the one that works if
 * Intl.DateTimeFormat#formatToParts misbehaves under Hermes); any other zone
 * goes through Intl and throws a clear error if the engine returns anything
 * other than finite integer fields.
 * Repositories never convert; they store and compare the strings as-is.
 * households.create fills households.timezone with deviceTimeZone().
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

/** The device's IANA timezone (households.create default), or 'UTC' when unavailable. */
export function deviceTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    return typeof tz === 'string' && tz.length > 0 ? tz : 'UTC'
  } catch {
    return 'UTC'
  }
}

type Fields = [y: number, mo: number, d: number, h: number, mi: number, s: number]

const formatters = new Map<string, Intl.DateTimeFormat>()

/** Calendar fields of `ms` (epoch millis) in the IANA zone `tz`. Throws RangeError on an unknown zone. */
function fieldsIn(ms: number, tz: string): Fields {
  let f = formatters.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
    formatters.set(tz, f)
  }
  const parts = f.formatToParts(ms)
  const num = (type: Intl.DateTimeFormatPartTypes): number => {
    const raw = parts.find((p) => p.type === type)?.value
    // Number('') is 0 and Number(' ') is 0: require plain digits, then a finite integer.
    const n = raw !== undefined && /^\d+$/.test(raw) ? Number(raw) : NaN
    if (!Number.isFinite(n) || !Number.isInteger(n)) {
      throw new Error(
        `Intl.DateTimeFormat#formatToParts returned no usable '${type}' field for timeZone ${JSON.stringify(tz)} ` +
          `(got ${JSON.stringify(raw)}); this JS engine cannot convert between time zones.`
      )
    }
    return n
  }
  // `% 24`: some engines print midnight as 24 even with hourCycle h23.
  return [num('year'), num('month'), num('day'), num('hour') % 24, num('minute'), num('second')]
}

/** Wall-clock fields as if they were UTC, in epoch millis (years 0-99 kept literal). */
function utcOf([y, mo, d, h, mi, s]: Fields): number {
  const t = new Date(Date.UTC(y, mo - 1, d, h, mi, s, 0))
  if (y < 100) t.setUTCFullYear(y, mo - 1, d)
  return t.getTime()
}

const format = ([y, mo, d, h, mi, s]: Fields) => `${pad(y, 4)}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(s)}`

/** Reject a missing/empty zone (JS callers, `as any`) rather than guess the device's. */
function assertTz(tz: unknown, who: string): asserts tz is string {
  if (typeof tz !== 'string' || tz.length === 0) {
    throw new Error(`${who} requires an IANA timezone (pass households.timezone); got ${JSON.stringify(tz)}.`)
  }
}

/**
 * Format a Date as wall-clock time in `tz`, an IANA zone: pass
 * households.timezone (required, see the TIMEZONE RULE above). Uses the
 * device-local getters, not Intl, when `tz` is the device's zone. Throws on
 * an invalid Date or a missing `tz`; an unknown zone throws a RangeError; an
 * engine whose Intl yields non-integer fields throws an Error.
 */
export function toWallClock(date: Date, tz: string): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) throw invalid(date, 'toWallClock date')
  assertTz(tz, 'toWallClock')
  if (tz !== deviceTimeZone()) return format(fieldsIn(Math.floor(date.getTime() / 1000) * 1000, tz))
  return format([date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()])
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

/** Offset of `tz` from UTC at instant `ms`, in millis. */
const offsetAt = (ms: number, tz: string) => utcOf(fieldsIn(ms, tz)) - ms

const DAY_MS = 86_400_000

/**
 * Parse a wall-clock string as time in `tz`, an IANA zone: pass
 * households.timezone (required, see the TIMEZONE RULE above). Uses the
 * device-local Date constructor, not Intl, when `tz` is the device's zone.
 * Throws on a malformed string or a missing `tz`; an unknown zone throws a
 * RangeError; an engine whose Intl yields non-integer fields throws an
 * Error. Either way a
 * time skipped by a spring-forward DST jump resolves the way `Date` does
 * (moved forward by the jump); an ambiguous fall-back time resolves to its
 * first occurrence.
 */
export function parseWallClock(value: string, tz: string): Date {
  assertWallClock(value, 'parseWallClock value')
  assertTz(tz, 'parseWallClock')
  const [y, mo, d, h, mi, s] = WALL_CLOCK_RE.exec(value)!.slice(1).map(Number)
  if (tz !== deviceTimeZone()) {
    const wall = utcOf([y, mo, d, h, mi, s])
    // The offsets on either side of any transition near this time (zones
    // never change offset twice within a day).
    const candidates = [wall - offsetAt(wall - DAY_MS, tz), wall - offsetAt(wall + DAY_MS, tz)]
    const exact = candidates.filter((t) => t + offsetAt(t, tz) === wall)
    // Overlap: two exact instants, take the first. Gap: none, so apply the
    // offset from before the jump, which lands after it (moved forward).
    return new Date(exact.length > 0 ? Math.min(...exact) : candidates[0])
  }
  const date = new Date(y, mo - 1, d, h, mi, s, 0)
  if (y < 100) date.setFullYear(y, mo - 1, d) // Date reads years 0-99 as 1900-1999
  return date
}

/** UTC ISO-8601 with millis and 'Z' -- the format of every non-event timestamp. */
export function toIsoUtc(date: Date): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) throw new Error('toIsoUtc: invalid Date')
  return date.toISOString()
}
