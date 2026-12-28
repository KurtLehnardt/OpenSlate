import { useQuery } from '@tanstack/react-query'
import { useHousehold } from '../../contexts/HouseholdContext'
import { getRepos } from '../../lib/db/client'
import type { EventView } from '../../lib/db/repos/types'
import { expandEventRows, rangeBoundToWallClock, type Occurrence } from '../../lib/recurrence'
import { PREFETCH_GC_TIME_MS } from '../../lib/external-calendar/refresh'
import { joinNames } from '../../lib/member-assign'
import { calSpan, dayToken, traceWord } from '../../lib/calendar-trace'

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
 * The events query for [startDate, endDate): the hook reads it and the
 * calendar prefetches the months either side of the one on screen with it,
 * under the same key. The household timezone is part of the key: stored times
 * are wall-clock in it, so a timezone change must not reuse cached entries.
 * `origin` only labels the read in the calendar trace ('view' or 'prefetch');
 * it is not part of the key.
 */
export function eventsQueryOptions(
  householdId: string | undefined,
  timezone: string | undefined,
  startDate: string,
  endDate: string,
  origin: 'view' | 'prefetch' = 'view'
) {
  return {
    queryKey: ['events', householdId, startDate, endDate, timezone],
    gcTime: PREFETCH_GC_TIME_MS,
    queryFn: async (): Promise<CalendarEventData[]> => {
      const done = calSpan('local', { origin: traceWord(origin), from: dayToken(startDate), to: dayToken(endDate) })
      try {
        const start = rangeBoundToWallClock(startDate)
        const end = rangeBoundToWallClock(endDate)
        const repos = await getRepos()
        const sqlStart = Date.now()
        const rows = await repos.events.listRange(householdId!, start, end)
        const expandStart = Date.now()
        const out = expandEventRows(rows, start, end).map(toCalendarEvent)
        done({ rows: rows.length, n: out.length, sqlMs: expandStart - sqlStart, expandMs: Date.now() - expandStart })
        return out
      } catch (error) {
        done({ failed: true })
        throw error
      }
    },
  }
}

/**
 * Calendar entries overlapping [startDate, endDate). The bounds are
 * wall-clock strings built from the displayed date fields
 * (lib/calendar-layout localDayStart), the way the views read stored times.
 */
export function useEventsQuery(startDate: string, endDate: string) {
  // The household timezone (device zone before onboarding).
  const { household, timezone } = useHousehold()
  const householdId = household?.id

  return useQuery({
    ...eventsQueryOptions(householdId, timezone, startDate, endDate),
    enabled: !!householdId && !!timezone,
    placeholderData: (previousData) => previousData,
  })
}
