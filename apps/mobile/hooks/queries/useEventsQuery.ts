import { useQuery } from '@tanstack/react-query'
import { db } from '../../lib/supabase'
import { useHousehold } from '../../contexts/HouseholdContext'
import { cacheEvents, getCachedEvents } from '../../lib/sqlite'
import { logError } from '../../lib/logger'

/**
 * Events are written as naive wall-clock strings (`EventForm` builds
 * `YYYY-MM-DDTHH:mm:ss` with no offset) and Postgres, running with TimeZone=UTC
 * for PostgREST, stores them verbatim as UTC. The calendar screens, however,
 * compute their range with `Date#toISOString()`, which shifts local midnight by
 * the device's UTC offset — so in UTC-7 a month query started at 07:00 on the
 * first day and dropped every event before 7am on that boundary.
 *
 * Normalising the bounds back to naive local wall-clock makes the filter match
 * the storage convention. This is idempotent for callers that already pass a
 * naive string, because `new Date('2026-09-14T00:00:00')` parses as local time.
 */
function toNaiveLocal(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  )
}

/**
 * Shape consumed by the calendar views, which declare nullable columns as
 * optional (`end_time?: string`). Normalising `null -> undefined` at this
 * boundary keeps one convention across the calendar instead of each view
 * guessing.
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
  members?: { name: string; color: string } | null
  [key: string]: unknown
}

function nullToUndefined<T>(value: T | null | undefined): T | undefined {
  return value ?? undefined
}

function normalize(row: Record<string, unknown>): CalendarEventData {
  return {
    ...row,
    id: row.id as string,
    title: (row.title as string) ?? '',
    start_time: row.start_time as string,
    all_day: !!row.all_day,
    household_id: nullToUndefined(row.household_id as string | null),
    member_id: nullToUndefined(row.member_id as string | null),
    description: nullToUndefined(row.description as string | null),
    end_time: nullToUndefined(row.end_time as string | null),
    location: nullToUndefined(row.location as string | null),
    color_override: nullToUndefined(row.color_override as string | null),
    recurrence_rule: nullToUndefined(row.recurrence_rule as string | null),
    recurrence_parent_id: nullToUndefined(row.recurrence_parent_id as string | null),
    reminder_minutes: nullToUndefined(row.reminder_minutes as number | null),
    created_at: nullToUndefined(row.created_at as string | null),
    updated_at: nullToUndefined(row.updated_at as string | null),
  }
}

export function useEventsQuery(startDate: string, endDate: string) {
  const { household } = useHousehold()
  const householdId = household?.id

  return useQuery({
    queryKey: ['events', householdId, startDate, endDate],
    queryFn: async (): Promise<CalendarEventData[]> => {
      const rangeStart = toNaiveLocal(startDate)
      const rangeEnd = toNaiveLocal(endDate)

      try {
        // Fetch from Supabase
        const { data: events, error } = await db
          .from('events')
          .select('*, members(name, color)')
          .eq('household_id', householdId!)
          .gte('start_time', rangeStart)
          .lte('start_time', rangeEnd)
          .order('start_time')

        if (error) throw error

        // Also fetch synced events
        const { data: syncedEvents, error: syncedError } = await db
          .from('synced_events')
          .select('*, synced_calendars(display_name, color)')
          .eq('household_id', householdId!)
          .gte('start_time', rangeStart)
          .lte('start_time', rangeEnd)

        if (syncedError) {
          // A synced-calendar failure should not hide the household's own events.
          logError('events-query', syncedError, { householdId })
        }

        // Cache in SQLite for offline
        if (events) await cacheEvents(events)

        return [
          ...(events ?? []).map((event) => normalize(event as Record<string, unknown>)),
          ...(syncedEvents ?? []).map((se) => {
            const row = se as Record<string, unknown>
            const calendar = row.synced_calendars as { color?: string | null } | null
            return normalize({
              ...row,
              id: `synced-${row.id as string}`,
              isSynced: true,
              color_override: (row.provider_color as string | null) ?? calendar?.color ?? null,
            })
          }),
        ]
      } catch (error) {
        // Offline fallback: read from SQLite cache
        const cached = await getCachedEvents(householdId!, rangeStart, rangeEnd)
        if (cached && cached.length > 0) {
          return cached.map((e) => normalize(e as unknown as Record<string, unknown>))
        }
        throw error // Re-throw if no cache available
      }
    },
    enabled: !!householdId,
    staleTime: 1000 * 60 * 5,
    placeholderData: (previousData) => previousData,
  })
}
