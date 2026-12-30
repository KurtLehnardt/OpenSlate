/**
 * OpenSlate's own events as the calendar, the Today screen and the command layer (lib/commands) read them. No React here:
 * the hooks and a command that runs without a screen use the same functions.
 */
import type { EventView } from './db/repos/types'
import { joinNames } from './member-assign'
import { expandEventRows, type Occurrence } from './recurrence'

/**
 * Shape consumed by the calendar views, which declare nullable columns as
 * optional (`end_time?: string`). Normalising `null -> undefined` at this
 * boundary keeps one convention across the calendar instead of each view
 * guessing.
 *
 * `start_time` / `end_time` are wall-clock strings in the household timezone.
 * For an expanded occurrence of a recurring series, `id` is the occurrence id
 * (lib/recurrence occurrenceId) and `series_id` / `occurrence_start` name the
 * series slot. `isSynced` is always false: external calendars are not stored
 * locally, the field stays so the calendar views need no change.
 */
export interface CalendarEventData {
  id: string
  household_id?: string
  member_id?: string
  title: string
  description?: string
  start_time: string
  end_time?: string
  all_day: boolean
  location?: string
  color_override?: string
  recurrence_rule?: string
  recurrence_parent_id?: string
  reminder_minutes?: number
  created_at?: string
  updated_at?: string
  isSynced?: boolean
  /**
   * The event's people for compact labels: `name` joins every member's name
   * ("Ann and Bo"), `color` is the primary member's. Null when nobody.
   */
  members?: { name: string; color: string } | null
  /** Every member of the event (schema v4), primary first. */
  memberIds?: string[]
  /** The same members with name and color, for avatar stacks. */
  assignees?: { id: string; name: string; color: string; avatar_url?: string | null }[]
  series_id?: string
  occurrence_start?: string
  /** The linked meal's category key, for a meal's calendar event (hidden categories are left out of the calendar). */
  meal_type?: string
  /** That meal's day, 'YYYY-MM-DD'. The event may stand on another one. */
  meal_date?: string
  /** That meal's dishes. The event may bear another title than theirs. */
  meal_dishes?: { title: string; extra_dishes: readonly { title?: string }[] }
  [key: string]: unknown
}

function nullToUndefined<T>(value: T | null | undefined): T | undefined {
  return value ?? undefined
}

export function toCalendarEvent(e: Occurrence<EventView>): CalendarEventData {
  return {
    id: e.id,
    title: e.title ?? '',
    start_time: e.start_time,
    all_day: !!e.all_day,
    household_id: e.household_id,
    member_id: nullToUndefined(e.member_id),
    description: nullToUndefined(e.description),
    end_time: nullToUndefined(e.end_time),
    location: nullToUndefined(e.location),
    color_override: nullToUndefined(e.color_override),
    recurrence_rule: nullToUndefined(e.recurrence_rule),
    recurrence_parent_id: nullToUndefined(e.recurrence_parent_id),
    reminder_minutes: nullToUndefined(e.reminder_minutes),
    created_at: e.created_at,
    updated_at: e.updated_at,
    exdates: e.exdates,
    original_start: nullToUndefined(e.original_start),
    series_id: nullToUndefined(e.series_id),
    occurrence_start: nullToUndefined(e.occurrence_start),
    isSynced: false,
    members:
      e.members.length > 0
        ? { name: joinNames(e.members.map((m) => m.name)), color: e.member?.color ?? e.members[0].color }
        : null,
    memberIds: e.memberIds,
    assignees: e.members,
    ...(e.mealType
      ? { meal_type: e.mealType, meal_date: e.mealDate ?? undefined, meal_dishes: e.mealDishes ?? undefined }
      : {}),
  }
}

/**
 * What `events.listRange` gave for [start, end), as the calendar shows it: each repeating event as its occurrences.
 * The bounds are wall-clock strings.
 */
export const ownCalendarEvents = (rows: EventView[], start: string, end: string): CalendarEventData[] =>
  expandEventRows(rows, start, end).map(toCalendarEvent)
