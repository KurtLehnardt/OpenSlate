/**
 * Building an `Intl.DateTimeFormat` is far more expensive than using one, and
 * on Hermes (the mobile engine) it is slower still: the calendar converts two
 * times per event on every render pass, so one formatter per call was the
 * bulk of the work of a month change on an older iPad. A formatter is
 * immutable and its options here depend only on the zone, so one is kept per
 * zone. A zone the engine rejects throws from the constructor and is never
 * cached, so it throws (or is reported as null) again next time, as before.
 */
const MAX_CACHED_ZONES = 64
const offsetFormatters = new Map<string, Intl.DateTimeFormat>()
const wallClockFormatters = new Map<string, Intl.DateTimeFormat>()

function cachedFormatter(
  cache: Map<string, Intl.DateTimeFormat>,
  tz: string,
  options: () => Intl.DateTimeFormatOptions
): Intl.DateTimeFormat {
  let formatter = cache.get(tz)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', options())
    // Zone names are few in practice; the cap only bounds a caller that passes arbitrary strings.
    if (cache.size >= MAX_CACHED_ZONES) cache.clear()
    cache.set(tz, formatter)
  }
  return formatter
}

/**
 * Resolve a timezone's UTC offset, in milliseconds, **at a specific instant**.
 *
 * The instant matters: zones that observe DST have two different offsets over
 * the course of a year, so an offset is only meaningful when paired with the
 * moment it was measured at.
 *
 * Returns `null` when the runtime cannot report an offset for the zone (e.g.
 * an unknown IANA identifier), so callers can distinguish "no offset" from
 * "an offset of zero".
 */
function offsetMsAt(instant: Date, tz: string): number | null {
  let tzName: string
  try {
    const formatter = cachedFormatter(offsetFormatters, tz, () => ({
      timeZone: tz,
      timeZoneName: 'shortOffset',
    }))
    tzName =
      formatter.formatToParts(instant).find(p => p.type === 'timeZoneName')
        ?.value ?? ''
  } catch {
    return null
  }

  // Shapes produced by `shortOffset`: "GMT", "GMT+0", "GMT-7", "GMT+5:30".
  const match = tzName.match(/^GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/)
  if (!match) return null
  // Bare "GMT" means a zero offset, not a parse failure.
  if (!match[1]) return 0

  const sign = match[1] === '-' ? -1 : 1
  const hours = parseInt(match[2], 10)
  const minutes = match[3] ? parseInt(match[3], 10) : 0
  // The sign applies to the whole hh:mm quantity. Applying it to the hours
  // alone makes every half-hour zone west of Greenwich wrong by twice its
  // minute component (e.g. GMT-3:30 resolving to -2:30).
  return sign * (hours * 60 + minutes) * 60 * 1000
}

/**
 * Convert a UTC date to the household's timezone for display.
 *
 * The returned Date is a *display shell*: its local components (getHours(),
 * getDate(), ...) read as the household's wall clock. Its epoch value is not
 * meaningful — do not use it for arithmetic or storage.
 */
export function toHouseholdTime(utcDate: Date, householdTz: string): Date {
  const formatter = cachedFormatter(wallClockFormatters, householdTz, () => ({
    timeZone: householdTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }))
  const parts = formatter.formatToParts(utcDate)
  const get = (type: string) => parts.find(p => p.type === type)?.value || '0'
  // `hour12: false` can render midnight as "24" in some ICU versions.
  const hour = parseInt(get('hour')) % 24
  return new Date(
    parseInt(get('year')),
    parseInt(get('month')) - 1,
    parseInt(get('day')),
    hour,
    parseInt(get('minute')),
    parseInt(get('second'))
  )
}

/**
 * Convert a household-local wall clock time to the UTC instant it denotes.
 *
 * `localDate` carries the intended wall clock in its **UTC components** — i.e.
 * `localDate.toISOString()` reads back as the household wall clock. Build one
 * with `new Date(Date.UTC(y, m, d, h, min))`. The result is a real instant.
 *
 * Deliberately independent of the host machine's timezone.
 *
 * Edge cases around DST boundaries:
 * - Ambiguous wall times (the repeated hour when clocks fall back) resolve to
 *   the *first* occurrence, i.e. the pre-transition offset.
 * - Nonexistent wall times (the skipped hour when clocks spring forward)
 *   resolve using the post-transition offset.
 */
export function toUTC(localDate: Date, householdTz: string): Date {
  // The wall clock read as if it were already UTC. This is not the answer, but
  // it is within one day of it, which is close enough to seed the lookup.
  const wallMs = localDate.getTime()

  // First pass: an offset resolved at the wall-clock stand-in instant. Away
  // from DST boundaries this is already correct.
  const guess = offsetMsAt(new Date(wallMs), householdTz)
  if (guess === null) return localDate

  // Second pass: re-resolve at the candidate instant. Within a day of a DST
  // transition the two passes disagree, and the second one is the offset that
  // actually applies at the moment being named.
  const candidate = wallMs - guess
  const actual = offsetMsAt(new Date(candidate), householdTz)
  if (actual === null || actual === guess) return new Date(candidate)
  return new Date(wallMs - actual)
}

/**
 * Format an event time for display in the household timezone
 */
export function formatEventTime(
  isoString: string,
  householdTz: string,
  options?: Intl.DateTimeFormatOptions
): string {
  const date = new Date(isoString)
  return date.toLocaleTimeString('en-US', {
    timeZone: householdTz,
    hour: 'numeric',
    minute: '2-digit',
    ...options,
  })
}

/**
 * Whether the zone's UTC offset changed in the 24 hours preceding `date`.
 */
export function isDSTTransition(date: Date, tz: string): boolean {
  const dayBefore = new Date(date.getTime() - 24 * 60 * 60 * 1000)
  return offsetMsAt(date, tz) !== offsetMsAt(dayBefore, tz)
}

/**
 * The zone's UTC offset in minutes at a given instant, or `null` for an
 * unrecognised zone. Exposed for callers that need the raw offset.
 */
export function getTimezoneOffsetMinutes(
  instant: Date,
  tz: string
): number | null {
  const ms = offsetMsAt(instant, tz)
  return ms === null ? null : ms / 60000
}
