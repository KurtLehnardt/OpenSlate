/**
 * The calendar display settings (issue #254): the day the week starts on, dim
 * events that have ended, shade weekend days. Pure, unit-testable under plain
 * node. This file is the one place that says which day a week starts on; the
 * stored form is in lib/calendar-display-store.ts.
 */

/** 0 Sunday, 1 Monday, 6 Saturday (Date#getDay numbers). */
export type WeekStartDay = 0 | 1 | 6

export interface CalendarDisplay {
  /** Null until a person chooses: the calendar and the meal plan then keep their usual starts below. */
  weekStart: WeekStartDay | null
  dimPast: boolean
  shadeWeekends: boolean
}

export const DEFAULT_CALENDAR_DISPLAY: CalendarDisplay = { weekStart: null, dimPast: false, shadeWeekends: false }

/** The usual first day of the calendar's weeks, and of the weekday pickers. */
export const CALENDAR_WEEK_START: WeekStartDay = 0
/** The usual first day of the meal planner's weeks. */
export const MEAL_WEEK_START: WeekStartDay = 1

export const calendarWeekStart = (choice: WeekStartDay | null): WeekStartDay => choice ?? CALENDAR_WEEK_START
export const mealWeekStart = (choice: WeekStartDay | null): WeekStartDay => choice ?? MEAL_WEEK_START

export const WEEK_START_CHOICES: readonly { value: WeekStartDay | null; label: string; detail?: string }[] = [
  { value: null, label: 'Usual', detail: 'Calendar from Sunday, meal plan from Monday' },
  { value: 0, label: 'Sunday' },
  { value: 1, label: 'Monday' },
  { value: 6, label: 'Saturday' },
]

/** The stored JSON as a setting; anything missing or unknown reads as its default. */
export function parseCalendarDisplay(raw: string | null | undefined): CalendarDisplay {
  let v: Partial<Record<keyof CalendarDisplay, unknown>> = {}
  try {
    const parsed: unknown = JSON.parse(raw ?? '')
    if (parsed && typeof parsed === 'object') v = parsed as typeof v
  } catch {
    // Nothing stored, or not JSON.
  }
  return {
    weekStart: v.weekStart === 0 || v.weekStart === 1 || v.weekStart === 6 ? v.weekStart : null,
    dimPast: v.dimPast === true,
    shadeWeekends: v.shadeWeekends === true,
  }
}

/** The place (0 to 6) of `weekday` in a week that starts on `start`. */
export const weekColumn = (weekday: number, start: WeekStartDay): number => (weekday - start + 7) % 7

/** The seven weekday numbers, in the order of a week that starts on `start`. */
export const orderedWeekdays = (start: WeekStartDay): number[] => Array.from({ length: 7 }, (_, i) => (start + i) % 7)

/** Local midnight of the first day of the week holding `date`. */
export function startOfWeek(date: Date, start: WeekStartDay): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - weekColumn(date.getDay(), start))
}

/**
 * The fourth day of the week that starts on `first`: the day a screen keeps to
 * stand for the week it shows, so that a change of the start day still shows
 * the week that shares most days with it.
 */
export function midWeek(first: Date): Date {
  return new Date(first.getFullYear(), first.getMonth(), first.getDate() + 3)
}

/** Saturday and Sunday. */
export const isWeekend = (weekday: number): boolean => weekday === 0 || weekday === 6

/** What the calendar shows: the selected day, a day of the shown month and a day of the shown week. */
export interface ShownDays {
  selected: Date
  month: Date
  week: Date
}

/**
 * What the calendar shows after a midnight (a wall display stays open for days). `was` is the 'YYYY-MM-DD' that
 * was today. A selected day that was today moves to the new today, and then the month follows if it showed
 * today. The week, which has no selected day, follows if it showed today. What a person chose stays. An unchanged
 * value keeps its identity. `kept` is a selected day that stays although it reads as `was`: a past day a link
 * asked for while the app still took it for today.
 */
export function afterMidnight(shown: ShownDays, was: string, now: Date, start: WeekStartDay, kept: Date | null = null): ShownDays {
  const before = new Date(`${was}T00:00:00`)
  const sameMonth = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth()
  const followed = shown.selected !== kept && shown.selected.toDateString() === before.toDateString()
  return {
    selected: followed ? now : shown.selected,
    month:
      followed && sameMonth(shown.month, before) && !sameMonth(shown.month, now)
        ? new Date(now.getFullYear(), now.getMonth(), 1)
        : shown.month,
    week: startOfWeek(shown.week, start).getTime() === startOfWeek(before, start).getTime() ? now : shown.week,
  }
}
