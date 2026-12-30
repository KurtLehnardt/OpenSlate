import { useQuery } from '@tanstack/react-query'
import { useHousehold } from '../../contexts/HouseholdContext'
import { getRepos } from '../../lib/db/client'
import { ownCalendarEvents, type CalendarEventData } from '../../lib/calendar-event'
import { rangeBoundToWallClock } from '../../lib/recurrence'
import { PREFETCH_GC_TIME_MS } from '../../lib/external-calendar/refresh'
import { calSpan, dayToken, traceWord } from '../../lib/calendar-trace'

export { toCalendarEvent, type CalendarEventData } from '../../lib/calendar-event'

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
        const out = ownCalendarEvents(rows, start, end)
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
