/**
 * Calendar helper for meal planning (P5, issue #78): the title, start and end
 * of the calendar event of a meal, ready to write.
 *
 * PURE: plain data in, plain data out. It reads no database and does not call
 * the events repository, so P6 (apply.ts) can compute events before writing.
 *
 * It adds nothing of its own to the rules, which live in lib/meal-event-time.ts
 * (merged with events.upsertForMeal, #157) and are the same ones that
 * upsertForMeal uses, so the two always agree:
 *   - slot times from households.settings.meal_plan.meal_times ('HH:mm', with
 *     defaults for a missing or malformed entry): mealSlotTime;
 *   - start = date + slot time, end = start + 45 wall-clock minutes, both
 *     passing assertWallClock, and a meal that ends after midnight ends on the
 *     NEXT date: mealEventTimes;
 *   - given the household time zone, a slot time that the zone's DST jump skips
 *     is resolved forward and the end is counted from that, so an event never
 *     ends before it starts;
 *   - the title is the meal's title, trimmed, and a blank one becomes the slot
 *     name: mealEventTitle.
 * This file only takes the settings as an object or JSON text and maps meals.
 * The household time zone is required: P6 must pass households.timezone.
 */
import { categoriesOf, categoryName } from './categories'
import { isMealSlot, MEAL_SLOTS, mealEventTimes, mealEventTitle, mealSlotTime } from '../meal-event-time'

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

/**
 * The calendar event of one meal. `settings` is households.settings, as the
 * decoded object or its JSON text (a missing or malformed meal_times gives the
 * defaults). `tz` is REQUIRED: it is households.timezone, and P6 (apply.ts)
 * must pass it, as wallclock.ts does for every other wall-clock call (there is
 * no silent device-zone default). It is what resolves a slot time inside a DST
 * jump the way upsertForMeal does, so an event never ends before it starts; an
 * unknown zone name keeps the time as written. Throws when `tz` is missing or
 * empty, `meal_type` is not a meal slot, or `date` is not a real date.
 */
export function mealCalendarEvent(meal: CalendarMeal, settings: HouseholdSettings, tz: string): MealCalendarEvent {
  if (typeof tz !== 'string' || tz === '') {
    throw new Error(`mealCalendarEvent requires the household time zone (pass households.timezone); got ${JSON.stringify(tz)}`)
  }
  if (!isMealSlot(meal.meal_type)) {
    throw new Error(`mealCalendarEvent needs a meal_type of ${MEAL_SLOTS.join(', ')}; got ${JSON.stringify(meal.meal_type)}`)
  }
  const { start, end } = mealEventTimes(meal.date, mealSlotTime(settingsObject(settings), meal.meal_type), tz)
  return { title: mealEventTitle(meal, categoryName(categoriesOf(settingsObject(settings)), meal.meal_type)), start_time: start, end_time: end }
}

/** `mealCalendarEvent` for each meal, in the same order. One bad meal throws, as a whole. */
export function mealCalendarEvents(meals: readonly CalendarMeal[], settings: HouseholdSettings, tz: string): MealCalendarEvent[] {
  return meals.map((m) => mealCalendarEvent(m, settings, tz))
}
