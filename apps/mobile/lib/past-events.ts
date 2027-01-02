/**
 * When a calendar event is past (Dim past events, issue #254): its end has
 * passed, in the household's zone; an all-day event only when its last day is
 * over. Pure logic for hooks/usePastEvents.ts.
 *
 * Event times are wall-clock strings (lib/wallclock.ts). Days are compared as
 * strings, and only an end that falls today is turned into an instant, so a
 * full month costs next to nothing.
 */
import { addDaysTo } from './event-days'
import { householdDayWindow } from './taskDay'
import { isWallClock, parseWallClock, toWallClock } from './wallclock'

export interface EventTimes {
  start_time: string
  end_time?: string | null
  all_day?: boolean | null
}

const HOUR_MS = 3_600_000

/**
 * The wall-clock time the event ends at; null when it cannot be read. A timed event without a later end lasts an
 * hour, but not past midnight, as the day and week grids draw it (gridEnd in lib/calendar-layout.ts): it is on its
 * start day only (lib/event-days.ts). An all-day one ends on its start day.
 */
export function endOf(e: EventTimes, zone: string): string | null {
  if (e.end_time && e.end_time > e.start_time) return isWallClock(e.end_time) ? e.end_time : null
  if (!isWallClock(e.start_time)) return null
  if (e.all_day) return e.start_time
  const end = toWallClock(new Date(parseWallClock(e.start_time, zone).getTime() + HOUR_MS), zone)
  const day = dayOf(e.start_time)
  return dayOf(end) === day ? end : `${addDaysTo(day, 1)}T00:00:00`
}

const dayOf = (wall: string) => wall.slice(0, 10)

/** "Is this event past at `now`?" for one reading of the clock, in `zone`. */
export function pastTest(now: number, zone: string): (event: EventTimes) => boolean {
  const today = dayOf(toWallClock(new Date(now), zone))
  return (event) => {
    const end = endOf(event, zone)
    if (end === null) return false
    const day = dayOf(end)
    if (day !== today) return day < today
    return !event.all_day && parseWallClock(end, zone).getTime() <= now
  }
}

/**
 * The next instant at which one of `events` can become past: the next end of
 * today, or the household midnight while any ends today or later. Null when all
 * are past already, so there is nothing to wait for.
 */
export function nextPastChange(events: readonly EventTimes[], now: number, zone: string): number | null {
  const today = dayOf(toWallClock(new Date(now), zone))
  const isPast = pastTest(now, zone)
  let next: number | null = null
  let midnight: number | null = null
  for (const event of events) {
    const end = endOf(event, zone)
    if (end === null || isPast(event)) continue
    // An all-day event, and one that ends on a later day, change no earlier than midnight.
    const at = !event.all_day && dayOf(end) === today
      ? parseWallClock(end, zone).getTime()
      : (midnight ??= Date.parse(householdDayWindow(zone, new Date(now)).endIso))
    if (next === null || at < next) next = at
  }
  return next
}
