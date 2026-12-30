/**
 * The list of everything the calendar shows: OpenSlate's own events, without those of hidden meal categories, then the
 * device calendars, the subscriptions and the repeating meals. No React: hooks/useCalendarEvents.ts keeps each part in
 * its cache and uses the parts of this file, and the command layer, which has no screen, uses `calendarEvents`.
 */
import type { CalendarEventData } from './calendar-event'
import { ownCalendarEvents } from './calendar-event'
import { withoutHiddenMealEvents } from './calendar-filter'
import type { DateRange } from './calendar-layout'
import type { EventView } from './db/repos/types'
import { externalToCalendarEvent, type ExternalAdapterContext } from './external-calendar/to-calendar-event'
import type { ExternalEvent } from './external-calendar/types'
import { categoriesOf } from './meal-plan/categories'

/** The meal categories that the family has hidden: the meal planner leaves out their meals, the calendar their events. */
export const hiddenMealTypes = (settings: unknown): string[] => categoriesOf(settings).filter((c) => c.hidden).map((c) => c.key)

interface MergeContext {
  /** The household's zone. Without one, external events cannot be placed. */
  timezone: string | undefined
  members: ExternalAdapterContext['members']
}

/** OpenSlate's own events, then the external ones as entries of the same kind. */
export const mergeCalendarEvents = (
  own: readonly CalendarEventData[],
  external: readonly ExternalEvent[],
  { timezone, members }: MergeContext
): CalendarEventData[] => [...own, ...(timezone ? external.map((e) => externalToCalendarEvent(e, { tz: timezone, members })) : [])]

/** The whole list for `range` (wall-clock strings in the household's zone) from what was read for it. */
export function calendarEvents(
  rows: EventView[],
  external: readonly ExternalEvent[],
  range: DateRange,
  context: MergeContext & { settings: unknown }
): CalendarEventData[] {
  const own = withoutHiddenMealEvents(ownCalendarEvents(rows, range.start, range.end), new Set(hiddenMealTypes(context.settings)))
  return mergeCalendarEvents(own, external, context)
}
