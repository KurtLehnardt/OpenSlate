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
 * scheduling. Every zone, the device's included, goes through ONE algorithm
 * (Intl.DateTimeFormat#formatToParts, one cached formatter per zone), never
 * the engine's local-time Date constructor or getters: engines differ on how
 * they resolve DST gaps and overlaps in local time (Hermes follows the
 * ES5.1 LocalTZA rule, V8 the newer one), so using the device path for one
 * zone and Intl for another could disagree by an hour. The helpers throw a
 * clear error if the engine returns anything other than in-range integer
 * Gregorian fields.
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

let cachedDeviceTz: string | null = null

function readDeviceTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    return typeof tz === 'string' && tz.length > 0 ? tz : 'UTC'
  } catch {
    return 'UTC'
  }
}

let watchStarted = false
/** The default (react-native AppState) watch is installed at most once. */
let defaultWatchInstalled = false

const reactNativeAppState: AppStateSubscribe = (onChange) => {
  const { AppState } = require('react-native') as typeof import('react-native')
  return AppState.addEventListener('change', onChange)
}
let defaultAppStateSubscribe: AppStateSubscribe = reactNativeAppState

/**
 * Tests only: replace the default (no-argument) AppState subscription and
 * forget that the default watch was installed. Pass null to restore.
 */
export function setDefaultAppStateSubscribeForTests(subscribe: AppStateSubscribe | null): void {
  defaultAppStateSubscribe = subscribe ?? reactNativeAppState
  defaultWatchInstalled = false
}

/**
 * The device's IANA timezone (households.create default), or 'UTC' when
 * unavailable. Cached (building an Intl.DateTimeFormat per call is slow);
 * the cache is dropped when the app returns to the foreground (see
 * watchDeviceTimeZone) or on refreshDeviceTimeZone().
 */
export function deviceTimeZone(): string {
  if (!watchStarted) {
    watchStarted = true
    watchDeviceTimeZone()
  }
  if (cachedDeviceTz === null) cachedDeviceTz = readDeviceTimeZone()
  return cachedDeviceTz
}

/** Drop the cached device zone; the next deviceTimeZone() re-reads it. */
export function refreshDeviceTimeZone(): void {
  cachedDeviceTz = null
}

/** The AppState-like subscription watchDeviceTimeZone needs. */
export type AppStateSubscribe = (onChange: (state: string) => void) => { remove(): void } | (() => void) | void

/**
 * Refresh the cached device zone whenever the app becomes 'active' (the user
 * may have changed the zone, or travelled, while it was in the background).
 * `subscribe` is injectable so Node tests never import react-native; with no
 * argument it lazily requires react-native's AppState and does nothing when
 * that is unavailable (Node, vitest). Runs once automatically on the first
 * deviceTimeZone() call. Without `subscribe` it is idempotent: calling it
 * again (app/_layout.tsx does at startup) does not add a second listener.
 */
export function watchDeviceTimeZone(subscribe?: AppStateSubscribe): void {
  watchStarted = true
  if (!subscribe) {
    if (defaultWatchInstalled) return
    defaultWatchInstalled = true
  }
  try {
    const sub: AppStateSubscribe = subscribe ?? defaultAppStateSubscribe
    sub((state) => {
      if (state === 'active') refreshDeviceTimeZone()
    })
  } catch {
    // No react-native here (Node): nothing to watch; refreshDeviceTimeZone() still works.
  }
}

type Fields = [y: number, mo: number, d: number, h: number, mi: number, s: number]

const formatters = new Map<string, Intl.DateTimeFormat>()

const MAX_OFFSET_MS = 14 * 3_600_000

/** [min, max] per field after the `% 24` hour fold. */
const RANGES: Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', [number, number]> = {
  year: [0, 9999],
  month: [1, 12],
  day: [1, 31],
  hour: [0, 24],
  minute: [0, 59],
  second: [0, 59],
}

/** Calendar fields of `ms` (epoch millis) in the IANA zone `tz`. Throws RangeError on an unknown zone. */
function fieldsIn(ms: number, tz: string): Fields {
  let f = formatters.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      // Pin the calendar and digits: a device locale/calendar preference
      // (Buddhist, Japanese, Arabic-Indic digits) must not change the fields.
      calendar: 'gregory',
      numberingSystem: 'latn',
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
  const bad = (what: string, got: unknown): Error =>
    new Error(
      `Intl.DateTimeFormat#formatToParts returned ${what} for timeZone ${JSON.stringify(tz)} ` +
        `(got ${JSON.stringify(got)}); this JS engine cannot convert between time zones.`
    )
  // An era or day period means the engine ignored the pinned options.
  const stray = parts.find((p) => p.type === 'era' || p.type === 'dayPeriod')
  if (stray) throw bad(`an unexpected '${stray.type}' part`, stray.value)
  const num = (type: keyof typeof RANGES): number => {
    const raw = parts.find((p) => p.type === type)?.value
    // Number('') is 0 and Number(' ') is 0: require plain ASCII digits first.
    const n = raw !== undefined && /^\d+$/.test(raw) ? Number(raw) : NaN
    if (!Number.isFinite(n) || !Number.isInteger(n)) throw bad(`no usable '${type}' field`, raw)
    const [lo, hi] = RANGES[type]
    if (n < lo || n > hi) throw bad(`an out-of-range '${type}' field`, raw)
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
 * households.timezone (required, see the TIMEZONE RULE above). Throws on an
 * invalid Date or a missing `tz`; an unknown zone throws a RangeError; an
 * engine whose Intl yields unusable fields throws an Error.
 */
export function toWallClock(date: Date, tz: string): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) throw invalid(date, 'toWallClock date')
  assertTz(tz, 'toWallClock')
  return format(fieldsIn(Math.floor(date.getTime() / 1000) * 1000, tz))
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
function offsetAt(ms: number, tz: string): number {
  const off = utcOf(fieldsIn(ms, tz)) - ms
  // No real zone is more than UTC+14 / UTC-12; anything larger is an engine bug.
  if (Math.abs(off) > MAX_OFFSET_MS) {
    throw new Error(`Intl produced an implausible UTC offset (${off} ms) for timeZone ${JSON.stringify(tz)}.`)
  }
  return off
}

const DAY_MS = 86_400_000

/**
 * Parse a wall-clock string as time in `tz`, an IANA zone: pass
 * households.timezone (required, see the TIMEZONE RULE above). Throws on a
 * malformed string or a missing `tz`; an unknown zone throws a RangeError; an
 * engine whose Intl yields unusable fields throws an Error. A
 * time skipped by a spring-forward DST jump resolves the way `Date` does
 * (moved forward by the jump); an ambiguous fall-back time resolves to its
 * first occurrence.
 */
export function parseWallClock(value: string, tz: string): Date {
  assertWallClock(value, 'parseWallClock value')
  assertTz(tz, 'parseWallClock')
  const [y, mo, d, h, mi, s] = WALL_CLOCK_RE.exec(value)!.slice(1).map(Number)
  const wall = utcOf([y, mo, d, h, mi, s])
  // The offsets on either side of any transition near this time (zones never
  // change offset twice within a day).
  const candidates = [wall - offsetAt(wall - DAY_MS, tz), wall - offsetAt(wall + DAY_MS, tz)]
  const exact = candidates.filter((t) => t + offsetAt(t, tz) === wall)
  // Overlap: two exact instants, take the first. Gap: none, so apply the
  // offset from before the jump, which lands after it (moved forward).
  return new Date(exact.length > 0 ? Math.min(...exact) : candidates[0])
}

/** UTC ISO-8601 with millis and 'Z' -- the format of every non-event timestamp. */
export function toIsoUtc(date: Date): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) throw new Error('toIsoUtc: invalid Date')
  return date.toISOString()
}
