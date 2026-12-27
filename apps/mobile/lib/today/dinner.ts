/**
 * The dinner tile's side of the calendar and its words (docs/specs/today-screen.md 3.3, 3.4). Pure.
 */
import type { CalendarEventData } from '../../hooks/queries/useEventsQuery'
import { MEAL_SERIES_KIND, mealSeriesSourceName } from '../external-calendar/meals/provider'
import { isExternalCalendarEvent } from '../external-calendar/to-calendar-event'

/**
 * Whether an event is the calendar's picture of a dinner: the event of a planned one while it stands on that dinner's
 * day, or a repeating one, which the calendar shows without storing it and which is known by the category's name, which
 * no two categories share. An event that was moved to another day says something the tile does not.
 */
export function dinnerEvents(categoryName: string): (event: CalendarEventData) => boolean {
  const source = mealSeriesSourceName(categoryName)
  return (event) => {
    if (event.meal_type === 'dinner') return event.start_time.slice(0, 10) === event.meal_date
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
