/**
 * The dinner tile's side of the calendar and its words (docs/specs/today-screen.md 3.3, 3.4). Pure.
 */
import type { CalendarEventData } from '../../hooks/queries/useEventsQuery'
import { MEAL_SERIES_KIND, mealSeriesSourceName } from '../external-calendar/meals/provider'
import { isExternalCalendarEvent } from '../external-calendar/to-calendar-event'
import { mealEventTimes, mealEventTitle } from '../meal-event-time'

/** The dinner category as far as it decides what its meals put on the calendar. */
export interface DinnerCategory {
  name: string
  /** 'HH:mm'. */
  time: string
  timezone?: string
}

/**
 * Whether the calendar event of a planned meal says no more than the meal put there: it stands on the meal's day at the
 * meal time, bears the title made of its dishes and has no place or note. Anything else was added by somebody, and the
 * tile does not show it. A meal time changed in settings does not move the events that are there: they are listed.
 */
function asPlanned(event: CalendarEventData, { name, time, timezone }: DinnerCategory): boolean {
  const day = event.meal_date
  if (!day || event.start_time.slice(0, 10) !== day || event.location || event.description) return false
  const { start, end } = mealEventTimes(day, time, timezone)
  const title = mealEventTitle({ ...event.meal_dishes, meal_type: 'dinner' }, name)
  return event.start_time === start && event.end_time === end && event.title === title
}

/**
 * Whether an event is the calendar's picture of a dinner that the tile already shows: the event of a planned one while
 * it is as the meal put it there, or a repeating one, which the calendar shows without storing it and which is known by
 * the category's name, which no two categories share.
 */
export function dinnerEvents(category: DinnerCategory): (event: CalendarEventData) => boolean {
  const source = mealSeriesSourceName(category.name)
  return (event) => {
    if (event.meal_type === 'dinner') return asPlanned(event, category)
    const other = event as CalendarEventData & { external?: unknown }
    return isExternalCalendarEvent(other) && other.external.sourceKind === MEAL_SERIES_KIND && other.sourceName === source
  }
}

/**
 * The line below the first dish, from the dishes of each meal of the day: "with green salad", "with fruit, 2 more". What
 * belongs to another meal is not eaten "with" it, nor counted there: "also Nuggets", "with fruit, also Nuggets". Null
 * for one dish.
 */
export function sidesLine(meals: readonly (readonly string[])[]): string | null {
  const [first = [], ...others] = meals
  const part = (word: string, dishes: readonly string[]) =>
    dishes.length === 0 ? null : `${word} ${dishes[0]}${dishes.length > 1 ? `, ${dishes.length - 1} more` : ''}`
  return [part('with', first.slice(1)), part('also', others.flat())].filter(Boolean).join(', ') || null
}
