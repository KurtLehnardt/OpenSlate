/**
 * What the dinner tile shows, its side of the calendar and its words (docs/specs/today-screen.md 3.3, 3.4). Pure, so that
 * the tile and the answer to "what is for dinner" (lib/commands/dinner.ts) are the same.
 */
import type { CalendarEventData } from '../calendar-event'
import { MEAL_SERIES_KIND, mealSeriesSourceName } from '../external-calendar/meals/provider'
import { isExternalCalendarEvent } from '../external-calendar/to-calendar-event'
import type { MealSeriesRecord } from '../db/rows'
import { mealEventTimes, mealEventTitle } from '../meal-event-time'
import { categoriesOf, type MealCategory } from '../meal-plan/categories'
import { occurrencesBySlot, slotKeyOf, slotView } from '../meal-repeat'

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
 * for one dish. `more` stands before the number: a voice needs a word there.
 */
export function sidesLine(meals: readonly (readonly string[])[], more = ', '): string | null {
  const [first = [], ...others] = meals
  const part = (word: string, dishes: readonly string[]) =>
    dishes.length === 0 ? null : `${word} ${dishes[0]}${dishes.length > 1 ? `${more}${dishes.length - 1} more` : ''}`
  return [part('with', first.slice(1)), part('also', others.flat())].filter(Boolean).join(', ') || null
}

/** There are always four categories. */
export const dinnerOf = (settings: unknown): MealCategory => categoriesOf(settings).find((c) => c.key === 'dinner')!

type SlotInput = Parameters<typeof slotView>[0]
/** The tile says nothing about diets: the meal planner does. */
const NO_RECIPES: SlotInput['recipesById'] = new Map()

export interface DinnerInput<M> {
  today: string
  /** `meals.listRange` and `mealSeries.listRange` for today. */
  meals: readonly (NonNullable<SlotInput['meal']> & { date: string; meal_type: string })[]
  series: readonly MealSeriesRecord[]
  settings: unknown
  members: readonly M[]
}

/** Everything that is planned for dinner today, for everybody: the meal and the repeating ones. Null when nothing is. */
export function dinnerSlot<M extends { id: string; name: string }>({ today, meals, series, settings, members }: DinnerInput<M>) {
  return slotView({
    meal: meals.find((m) => m.date === today && m.meal_type === 'dinner'),
    series: occurrencesBySlot([...series], today, today).get(slotKeyOf(today, 'dinner')) ?? [],
    recipesById: NO_RECIPES,
    settings,
    members,
    selection: [],
    activeMemberIds: members.map((m) => m.id),
  })
}

interface Titled {
  title: string
}

/** The titles of every dish, the first of which is the dish in large letters, and the line below it (sidesLine). */
export function dinnerWords(slot: { dishes: readonly Titled[]; rows: readonly { dishes: readonly Titled[] }[] }, category: string, more?: string): { titles: string[]; sides: string | null } {
  const titled = (dish: Titled) => dish.title.trim() || category
  return { titles: slot.dishes.map(titled), sides: sidesLine(slot.rows.map((r) => r.dishes.map(titled)), more) }
}
