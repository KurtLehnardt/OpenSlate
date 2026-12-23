/**
 * When the calendar event of a meal starts and ends.
 *
 * Start = the meal's date + the slot's time, End = start + 45 minutes, both
 * household wall-clock strings (see wallclock.ts). Nothing here converts a
 * time zone: the strings are already in the household's zone and the 45
 * minutes are wall-clock minutes (shiftWallClock, as lib/recurrence.ts does
 * for event durations), so the result is identical on a DST-change day and on
 * every device. A slot time the household's DST jump skips (02:30 on the
 * spring-forward night) is resolved the way the calendar will show it
 * (parseWallClock moves it forward by the jump: 03:30), and the end is
 * counted from that resolved start (04:15), so the event never ends before it
 * starts. Without a zone (or with an unknown one) nothing is resolved.
 *
 * Slot times come from households.settings.meal_plan.meal_times
 * ({ breakfast, lunch, dinner, snack }: 'HH:mm', written by the meal planning
 * settings screen). A missing, non-object or malformed entry falls back to the
 * default for that slot.
 */
import { assertWallClock, parseWallClock, toWallClock } from './wallclock'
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

/**
 * { start, end } wall-clock strings for a meal on `date` ('YYYY-MM-DD') at
 * `time` ('HH:mm'). `tz` is the household timezone, used only to resolve a
 * start time that its DST jump skips.
 */
export function mealEventTimes(date: string, time: string, tz?: string): { start: string; end: string } {
  if (!DATE.test(date) || !HH_MM.test(time)) {
    throw new Error(`mealEventTimes needs a date 'YYYY-MM-DD' and a time 'HH:mm'; got ${date} and ${time}`)
  }
  let start = `${date}T${time}:00`
  assertWallClock(start, 'meal event start')
  if (tz) {
    try {
      start = toWallClock(parseWallClock(start, tz), tz)
    } catch {
      // unknown zone or an engine without Intl zones: keep the time as written
    }
  }
  return { start, end: shiftWallClock(start, MEAL_EVENT_MINUTES * 60_000) }
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** Longest joined title of a meal with several dishes before later dishes become "+N" (spec 8; a starting value). */
export const MEAL_EVENT_TITLE_CHARS = 60

/**
 * The title of a meal's calendar event (docs/specs/meal-planner-depth.md 8).
 * The first dish is the meal's title, trimmed; a title that is empty or only
 * spaces becomes the slot name ("Dinner"), or "Meal" for an unknown slot.
 * `categoryName` is the household's name for the slot
 * (lib/meal-plan/categories.ts, "Dessert"); it replaces the default slot name.
 * The dishes in `extra_dishes` follow, joined with ", " ("Tacos, rice,
 * beans"). Over MEAL_EVENT_TITLE_CHARS, the title keeps the whole dish titles
 * that fit and adds "+N" for the rest; the first dish is always kept whole. A
 * one-dish meal keeps exactly the title it had before several dishes existed.
 * Every place that writes a meal event (events.upsertForMeal,
 * events.retitleForMeal and the planning helpers in lib/meal-plan) uses this one rule.
 */
export function mealEventTitle(
  meal: { title?: unknown; meal_type?: unknown; extra_dishes?: readonly { title?: unknown }[] | null },
  categoryName?: string
): string {
  const titled = typeof meal.title === 'string' ? meal.title.trim() : ''
  const named = typeof categoryName === 'string' ? categoryName.trim() : ''
  const fallback = named !== '' && isMealSlot(meal.meal_type) ? named : isMealSlot(meal.meal_type) ? capitalize(meal.meal_type) : 'Meal'
  const first = titled !== '' ? titled : fallback
  const extras = (Array.isArray(meal.extra_dishes) ? meal.extra_dishes : [])
    .map((d) => (d && typeof d.title === 'string' ? d.title.trim() : ''))
    .filter((t) => t !== '')
  if (extras.length === 0) return first
  const all = [first, ...extras]
  const joined = all.join(', ')
  if (joined.length <= MEAL_EVENT_TITLE_CHARS) return joined
  const withRest = (k: number) => `${all.slice(0, k).join(', ')} +${all.length - k}`
  let kept = 1
  while (kept + 1 < all.length && withRest(kept + 1).length <= MEAL_EVENT_TITLE_CHARS) kept++
  return withRest(kept)
}

/** Whole days from date key `from` to date key `to` ('YYYY-MM-DD', UTC arithmetic: DST cannot interfere). */
export function dateKeyDiffDays(from: string, to: string): number {
  const ms = (k: string) => {
    const [y, m, d] = k.split('-').map(Number)
    return Date.UTC(y, m - 1, d)
  }
  return Math.round((ms(to) - ms(from)) / 86_400_000)
}
