/**
 * Household-day windows for chores.
 *
 * "Done today" means: completed_at (a UTC instant) falls inside the calendar
 * day of the HOUSEHOLD timezone (households.timezone), never the UTC day or
 * the device's. The window is returned as two UTC ISO instants so it can be
 * handed to SQL as-is (`completed_at >= start AND completed_at < end`):
 * completed_at strings all share one format (UTC, millis, Z), so lexical order
 * is time order.
 */
import { logWarn } from './logger'
import { deviceTimeZone, parseWallClock, toIsoUtc, toWallClock } from './wallclock'

export interface DayWindow {
  /** Inclusive start of the household's calendar day, UTC ISO. */
  startIso: string
  /** Exclusive end (start of the next day), UTC ISO. */
  endIso: string
}

/** Invalid zones already warned about: the fallback runs on every render, the warning once. */
const warnedZones = new Set<string>()

/** `tz` when it is a usable IANA zone, else the device zone (never throws). */
export function usableZone(now: Date, tz: string): string {
  try {
    toWallClock(now, tz)
    return tz
  } catch {
    // A stale or hand-edited households.timezone must not break the board.
    const fallback = deviceTimeZone()
    if (!warnedZones.has(tz)) {
      warnedZones.add(tz)
      logWarn('taskDay', `households.timezone ${JSON.stringify(tz)} is not usable; using the device zone ${fallback}`)
    }
    return fallback
  }
}

/** Test hook: forget which invalid zones were already warned about. */
export function resetTaskDayWarnings(): void {
  warnedZones.clear()
}

/**
 * The calendar day containing `now` in `tz` (the household timezone, always
 * passed explicitly), as UTC instants.
 */
export function householdDayWindow(tz: string, now: Date = new Date()): DayWindow {
  const zone = usableZone(now, tz)
  const day = toWallClock(now, zone).slice(0, 10)
  const [y, m, d] = day.split('-').map(Number)
  const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
  return {
    startIso: toIsoUtc(parseWallClock(`${day}T00:00:00`, zone)),
    endIso: toIsoUtc(parseWallClock(`${next}T00:00:00`, zone)),
  }
}

/** Whether any of `completedAt` (UTC ISO strings) falls on the current day in `tz`. */
export function isCompletedToday(completedAt: readonly string[], tz: string, now: Date = new Date()): boolean {
  if (completedAt.length === 0) return false
  const { startIso, endIso } = householdDayWindow(tz, now)
  return completedAt.some((iso) => {
    const t = new Date(iso)
    if (Number.isNaN(t.getTime())) return false
    const at = toIsoUtc(t)
    return at >= startIso && at < endIso
  })
}

/** Added to the midnight delay so the timer fires safely inside the new day. */
export const MIDNIGHT_MARGIN_MS = 500

/**
 * Milliseconds from `now` until the next household midnight in `tz` (plus
 * MIDNIGHT_MARGIN_MS), i.e. until the "today" used by householdDayWindow
 * changes. Follows DST (23- and 25-hour days). Never below the margin. An
 * unusable zone falls back to the device zone, like householdDayWindow.
 */
export function msUntilHouseholdMidnight(now: Date, tz: string): number {
  const { endIso } = householdDayWindow(tz, now)
  return Math.max(new Date(endIso).getTime() - now.getTime(), 0) + MIDNIGHT_MARGIN_MS
}

/**
 * Query key prefixes whose data is computed against the household day at
 * fetch time (useTasksQuery's isCompletedToday), so they must be refetched
 * when the household day rolls over even though no table changed.
 */
export const DAY_DEPENDENT_QUERY_KEYS: readonly string[] = ['tasks']
