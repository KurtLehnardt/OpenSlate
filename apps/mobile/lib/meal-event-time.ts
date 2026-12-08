/**
 * When the calendar event of a meal starts and ends.
 *
 * Start = the meal's date + the slot's time, End = start + 45 minutes, both
 * household wall-clock strings (see wallclock.ts). Nothing here converts a
 * time zone: the strings are already in the household's zone and the 45
 * minutes are wall-clock minutes (shiftWallClock, as lib/recurrence.ts does
 * for event durations), so the result is identical on a DST-change day and on
 * every device. A slot time the household's DST jump skips (02:30 on the
 * spring-forward night) is kept as written.
 *
 * Slot times come from households.settings.meal_plan.meal_times
 * ({ breakfast, lunch, dinner, snack }: 'HH:mm', written by the meal planning
 * settings screen). A missing, non-object or malformed entry falls back to the
 * default for that slot.
 */
import { assertWallClock } from './wallclock'
import { shiftWallClock } from './recurrence'

export const MEAL_SLOTS = ['breakfast', 'lunch', 'dinner', 'snack'] as const
export type MealSlot = (typeof MEAL_SLOTS)[number]

export const DEFAULT_MEAL_TIMES: Readonly<Record<MealSlot, string>> = {
  breakfast: '08:00',
  lunch: '12:00',
  dinner: '18:00',
  snack: '15:00',
}

/** Length of a meal's calendar event. */
export const MEAL_EVENT_MINUTES = 45

export const isMealSlot = (v: unknown): v is MealSlot => (MEAL_SLOTS as readonly unknown[]).includes(v)

const HH_MM = /^([01]\d|2[0-3]):([0-5]\d)$/
const DATE = /^\d{4}-\d{2}-\d{2}$/

/** The slot's 'HH:mm' from a households.settings object, or the default. */
export function mealSlotTime(settings: unknown, slot: MealSlot): string {
  if (settings && typeof settings === 'object' && !Array.isArray(settings)) {
    const plan = (settings as Record<string, unknown>).meal_plan
    if (plan && typeof plan === 'object' && !Array.isArray(plan)) {
      const times = (plan as Record<string, unknown>).meal_times
      if (times && typeof times === 'object' && !Array.isArray(times)) {
        const t = (times as Record<string, unknown>)[slot]
        if (typeof t === 'string' && HH_MM.test(t)) return t
      }
    }
  }
  return DEFAULT_MEAL_TIMES[slot]
}

/** { start, end } wall-clock strings for a meal on `date` ('YYYY-MM-DD') at `time` ('HH:mm'). */
export function mealEventTimes(date: string, time: string): { start: string; end: string } {
  if (!DATE.test(date) || !HH_MM.test(time)) {
    throw new Error(`mealEventTimes needs a date 'YYYY-MM-DD' and a time 'HH:mm'; got ${date} and ${time}`)
  }
  const start = `${date}T${time}:00`
  assertWallClock(start, 'meal event start')
  return { start, end: shiftWallClock(start, MEAL_EVENT_MINUTES * 60_000) }
}
