/**
 * Calendar helper for meal planning (P5, issue #78): the title, start and end
 * of the calendar event of a meal.
 *
 * PURE: plain data in, plain data out. It reads no database and does not
 * depend on the events repository, so P6 (apply.ts) can call it before
 * writing.
 *
 * Start = the meal's date + the slot's time, end = start + 45 minutes. Both
 * are household wall-clock strings (see wallclock.ts) and both pass
 * assertWallClock. Nothing here converts a time zone: the 45 minutes are
 * wall-clock minutes (shiftWallClock, as lib/recurrence.ts does for event
 * durations), so the result is the same on a DST-change day and on every
 * device, and a meal that starts at 23:30 ends at 00:15 on the NEXT date
 * (month and year ends and leap days included).
 *
 * Slot times come from households.settings.meal_plan.meal_times
 * ({ breakfast, lunch, dinner, snack }: 'HH:mm'). A missing, non-object or
 * malformed entry falls back to the default for that slot.
 *
 * CONVENTIONS shared with PR #157 (P4, events.upsertForMeal, which is not
 * merged yet): the names, the defaults, the 45 minutes, the 'HH:mm' rule and
 * the event title (the meal's title) are the ones its lib/meal-event-time.ts
 * uses, so the two give the same times. This file does not import it. Once
 * #157 is on main, MEAL_SLOTS, MealSlot, isMealSlot, DEFAULT_MEAL_TIMES,
 * MEAL_EVENT_MINUTES, mealSlotTime and mealEventTimes should be imported from
 * there and removed here.
 */
import { PLAN_SLOTS, type PlanSlot } from '@skylite/shared'
import { shiftWallClock } from '../recurrence'
import { assertWallClock } from '../wallclock'

export const MEAL_SLOTS = PLAN_SLOTS
export type MealSlot = PlanSlot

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

function plainObject(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

/**
 * households.settings as the callers hold it: the decoded object, or the JSON
 * text of it (the raw column). Text is parsed; text that is not JSON, and any
 * other value, gives the default times.
 */
export type HouseholdSettings = object | string | null | undefined

function settingsObject(settings: HouseholdSettings): object | null {
  if (typeof settings !== 'string') return settings && typeof settings === 'object' ? settings : null
  try {
    const parsed: unknown = JSON.parse(settings)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/** The slot's 'HH:mm' from a households.settings object (or its JSON text), or the default. Never throws. */
export function mealSlotTime(settings: HouseholdSettings, slot: MealSlot): string {
  const times = plainObject(plainObject(plainObject(settingsObject(settings))?.meal_plan)?.meal_times)
  const t = times && Object.prototype.hasOwnProperty.call(times, slot) ? times[slot] : undefined
  return typeof t === 'string' && HH_MM.test(t) ? t : DEFAULT_MEAL_TIMES[slot]
}

/**
 * { start, end } wall-clock strings for a meal on `date` ('YYYY-MM-DD') at
 * `time` ('HH:mm'). Throws on a date that is not a real calendar date or a
 * malformed time: those are programming errors, and P6 runs inside one
 * transaction that should roll back.
 */
export function mealEventTimes(date: string, time: string): { start: string; end: string } {
  if (!DATE.test(date) || !HH_MM.test(time)) {
    throw new Error(`mealEventTimes needs a date 'YYYY-MM-DD' and a time 'HH:mm'; got ${JSON.stringify(date)} and ${JSON.stringify(time)}`)
  }
  const start = `${date}T${time}:00`
  assertWallClock(start, 'meal event start')
  const end = shiftWallClock(start, MEAL_EVENT_MINUTES * 60_000)
  assertWallClock(end, 'meal event end')
  return { start, end }
}

/** The parts of a meals row that decide its event. */
export interface CalendarMeal {
  /** `YYYY-MM-DD`, the household's calendar day. */
  date: string
  meal_type: string
  title: string
}

export interface MealCalendarEvent {
  /** The meal's title, trimmed. A blank title becomes the slot name ("Dinner"). */
  title: string
  /** events.start_time: 'YYYY-MM-DDTHH:mm:ss'. */
  start_time: string
  /** events.end_time: 45 minutes after the start, on the next date when it crosses midnight. */
  end_time: string
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** The event title of a meal: its title, or the slot name when the title is blank. */
export function mealEventTitle(meal: Pick<CalendarMeal, 'title' | 'meal_type'>): string {
  const title = typeof meal.title === 'string' ? meal.title.trim() : ''
  if (title !== '') return title
  return isMealSlot(meal.meal_type) ? capitalize(meal.meal_type) : 'Meal'
}

/**
 * The calendar event of one meal. `settings` is households.settings, as the
 * decoded object or its JSON text (a missing or malformed meal_times gives the
 * defaults). Throws when `meal_type` is not a meal slot or `date` is not a real date.
 */
export function mealCalendarEvent(meal: CalendarMeal, settings?: HouseholdSettings): MealCalendarEvent {
  if (!isMealSlot(meal.meal_type)) {
    throw new Error(`mealCalendarEvent needs a meal_type of ${MEAL_SLOTS.join(', ')}; got ${JSON.stringify(meal.meal_type)}`)
  }
  const { start, end } = mealEventTimes(meal.date, mealSlotTime(settings, meal.meal_type))
  return { title: mealEventTitle(meal), start_time: start, end_time: end }
}

/** `mealCalendarEvent` for each meal, in the same order. One bad meal throws, as a whole. */
export function mealCalendarEvents(meals: readonly CalendarMeal[], settings?: HouseholdSettings): MealCalendarEvent[] {
  return meals.map((m) => mealCalendarEvent(m, settings))
}
