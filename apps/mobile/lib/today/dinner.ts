/**
 * What the dinner tile shows, its side of the calendar and its words (docs/specs/today-screen.md 3.3, 3.4). Pure, so that
 * the tile and the answer to "what is for dinner" (lib/commands/dinner.ts) are the same. And what the tile says of the
 * dinner it suggests when none is planned (docs/specs/recipe-ideas.md 5.1).
 */
import type { CalendarEventData } from '../calendar-event'
import { MEAL_SERIES_KIND, mealSeriesSourceName } from '../external-calendar/meals/provider'
import { isExternalCalendarEvent } from '../external-calendar/to-calendar-event'
import type { MealSeriesRecord } from '../db/rows'
import { mealEventTimes, mealEventTitle } from '../meal-event-time'
import { categoriesOf, type MealCategory } from '../meal-plan/categories'
import { occurrencesBySlot, slotKeyOf, slotView } from '../meal-repeat'
import { leftoverLabel, type Leftover } from '../recipe-ideas/leftover-food'
import type { Idea } from '../recipe-ideas/suggestions'
import { CHECK_SETTINGS, ideaLabel, ideasHeading, notKnownText } from '../recipe-ideas/words'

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
export function dinnerSlot<M extends { id: string; name: string }>({ today, meals, series, members }: DinnerInput<M>) {
  return slotView({
    meal: meals.find((m) => m.date === today && m.meal_type === 'dinner'),
    series: occurrencesBySlot([...series], today, today).get(slotKeyOf(today, 'dinner')) ?? [],
    recipesById: NO_RECIPES,
    // Without the recipes no warning could be the one Meals gives, so Today gives none.
    settings: null,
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

// --- the suggestion -------------------------------------------------------------------------------------------------

/**
 * The idea the tile shows: the one that "Another idea" stepped to, else the first, which is the one on Meals. `next` is
 * the one after it, round and round; null when there is no other.
 */
export function shownIdea<I extends { recipeId: string }>(ideas: readonly I[], chosen: string | null): { idea: I; next: string | null } | null {
  const at = Math.max(0, ideas.findIndex((i) => i.recipeId === chosen))
  const idea = ideas[at]
  if (!idea) return null
  return { idea, next: ideas.length > 1 ? ideas[(at + 1) % ideas.length]!.recipeId : null }
}

/**
 * The words of a suggestion on the tile: one reason, because of the tile's size, and every warning that the family must
 * know before it plans the dish. `warning`: food settings that nobody enforces.
 */
export function tileIdeaWords(idea: Idea, { warning, foodRules }: { warning: boolean; foodRules: boolean }) {
  const heading = ideasHeading('today')
  const notKnown = notKnownText(idea, foodRules)
  const check = warning ? CHECK_SETTINGS : null
  return {
    heading,
    reason: idea.sentences[0]?.text ?? null,
    warnings: [check, notKnown].filter((text): text is string => text !== null),
    // All of it for VoiceOver, as on Meals, but for the heading: the tile has one of its own, which is read before it.
    label: ideaLabel(idea, notKnown, check),
  }
}

/** The same words for leftovers, which are offered before any recipe (3.3). */
export function tileLeftoverWords(leftover: Leftover, { warning }: { warning: boolean }) {
  const check = warning ? CHECK_SETTINGS : null
  return {
    heading: ideasHeading('today'),
    reason: leftover.useBy,
    warnings: [leftover.problem, check].filter((text): text is string => text !== null),
    label: leftoverLabel(leftover, check),
  }
}
