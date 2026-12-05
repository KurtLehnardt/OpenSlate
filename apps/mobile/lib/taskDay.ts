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
import { parseWallClock, toIsoUtc, toWallClock } from './wallclock'

export interface DayWindow {
  /** Inclusive start of the household's calendar day, UTC ISO. */
  startIso: string
  /** Exclusive end (start of the next day), UTC ISO. */
  endIso: string
}

/** `tz` when it is a usable IANA zone, else undefined (device zone). */
function usableZone(now: Date, tz?: string | null): string | undefined {
  if (!tz) return undefined
  try {
    toWallClock(now, tz)
    return tz
  } catch {
    // A stale or hand-edited households.timezone must not break the board.
    return undefined
  }
}

/** The calendar day containing `now` in the household zone, as UTC instants. */
export function householdDayWindow(tz?: string | null, now: Date = new Date()): DayWindow {
  const zone = usableZone(now, tz)
  const day = toWallClock(now, zone).slice(0, 10)
  const [y, m, d] = day.split('-').map(Number)
  const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
  return {
    startIso: toIsoUtc(parseWallClock(`${day}T00:00:00`, zone)),
    endIso: toIsoUtc(parseWallClock(`${next}T00:00:00`, zone)),
  }
}

/** Whether any of `completedAt` (UTC ISO strings) falls on the household's current day. */
export function isCompletedToday(
  completedAt: readonly string[],
  tz?: string | null,
  now: Date = new Date()
): boolean {
  if (completedAt.length === 0) return false
  const { startIso, endIso } = householdDayWindow(tz, now)
  return completedAt.some((iso) => {
    const t = new Date(iso)
    if (Number.isNaN(t.getTime())) return false
    const at = toIsoUtc(t)
    return at >= startIso && at < endIso
  })
}
