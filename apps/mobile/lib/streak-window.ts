import { householdTodayKey } from './dates'
import { addDays, STREAK_LOOKBACK_DAYS } from './task-schedule'
import { householdDayWindow } from './taskDay'
import { parseWallClock } from './wallclock'

/** Start of the household day STREAK_LOOKBACK_DAYS before today (UTC ISO): the completions that the chores are read with. */
export function streakWindowStartIso(timezone: string, now: Date = new Date()): string {
  const today = householdTodayKey(timezone)
  try {
    return parseWallClock(`${addDays(today, -STREAK_LOOKBACK_DAYS)}T00:00:00`, timezone).toISOString()
  } catch {
    return householdDayWindow(timezone, now).startIso
  }
}
