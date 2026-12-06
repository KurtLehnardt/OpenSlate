/**
 * When should an always-foreground app re-run the planner on its own?
 * The plan holds at most 60 notifications, so once the last one has fired the
 * rest of the window is unscheduled; and a new household day changes the
 * digest (recurring tasks, completions) and the rolling window. Whichever
 * comes first.
 */
import { parseWallClock, toWallClock } from '../wallclock'
import type { PlannedNotification } from './planner'

/** Never re-run more often than this, whatever the plan says. */
export const MIN_RESCHEDULE_DELAY_MS = 60_000

/** Start of the household's next calendar day after `now`. */
export function nextHouseholdMidnight(now: Date, tz: string): Date {
  const [y, m, d] = toWallClock(now, tz).slice(0, 10).split('-').map(Number)
  const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
  return parseWallClock(`${next}T00:00:00`, tz)
}

/** The instant to re-run the planner: min(last planned fire time, next household midnight), at least a minute away. */
export function nextRescheduleAt(plan: readonly PlannedNotification[], now: Date, tz: string): Date {
  const midnight = nextHouseholdMidnight(now, tz).getTime()
  const last = plan.reduce((m, n) => Math.max(m, n.fireAt.getTime()), -Infinity)
  const at = plan.length > 0 ? Math.min(last, midnight) : midnight
  return new Date(Math.max(at, now.getTime() + MIN_RESCHEDULE_DELAY_MS))
}
