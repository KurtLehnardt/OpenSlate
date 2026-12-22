import { useEffect, useRef } from 'react'
import { InteractionManager } from 'react-native'
import { useIsFetching, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useHousehold } from '../contexts/HouseholdContext'
import { adjacentMonthQueryRanges, wallClockRange } from '../lib/calendar-layout'
import { EXTERNAL_PROVIDERS, PREFETCH_GC_TIME_MS, prefetchExternalEvents } from '../lib/external-calendar/providers'
import { EXTERNAL_EVENTS_KEY } from '../lib/external-calendar/refresh'
import type { ExternalEventProvider } from '../lib/external-calendar/types'
import { eventsQueryOptions } from './queries/useEventsQuery'

/** How long the calendar must have been idle (nothing it shows being read) before the neighbours are read. */
export const PREFETCH_IDLE_MS = 400

/**
 * Read the months before and after `month` into the query cache, under the
 * keys the month view uses when the person moves there: OpenSlate's own events
 * and every external provider's. Entries already cached and fresh are not read
 * again, and nothing here ever rejects.
 */
export async function prefetchAdjacentMonths(
  queryClient: QueryClient,
  month: Date,
  householdId: string,
  timezone: string,
  providers: readonly ExternalEventProvider[] = EXTERNAL_PROVIDERS
): Promise<void> {
  // One month at a time, the next first: ICS expansion is synchronous (up to 1.5 s a read on the JS thread), so two at once would block longer.
  // Kept 45 min with no screen on it (the default 5 min would drop it on a display left on one month), and skipped while read within the poll interval.
  const ranges = adjacentMonthQueryRanges(month)
  for (const range of [ranges[1], ranges[0]]) {
    const reads: Promise<void>[] = [
      queryClient.prefetchQuery({
        ...eventsQueryOptions(householdId, timezone, range.start, range.end),
        gcTime: PREFETCH_GC_TIME_MS,
      }),
    ]
    const external = wallClockRange(range, timezone)
    if (external) reads.push(prefetchExternalEvents(queryClient, external, providers))
    await Promise.all(reads)
  }
}

const isCalendarQuery = (key: readonly unknown[]) => key[0] === 'events' || key[0] === EXTERNAL_EVENTS_KEY

/**
 * While the month view shows `month`, prefetch the months either side once the
 * visible month has been read, so moving to the next or previous month shows
 * its events at once instead of waiting for SQLite and EventKit. It waits until
 * no calendar query is running and the screen has been idle a moment, so it
 * never competes with the month on screen. Each month's neighbours are read
 * once per visit; a neighbour invalidated later (a write, a settings change)
 * is read again when it comes on screen, as any month is.
 */
export function usePrefetchAdjacentMonths(month: Date, enabled: boolean): void {
  const queryClient = useQueryClient()
  const { household, timezone } = useHousehold()
  const householdId = household?.id
  const busy = useIsFetching({ predicate: (q) => isCalendarQuery(q.queryKey) }) > 0
  const year = month.getFullYear()
  const monthIndex = month.getMonth()
  const done = useRef<string | null>(null)

  useEffect(() => {
    if (!enabled || busy || !householdId || !timezone) return
    const key = `${householdId}|${timezone}|${year}-${monthIndex}`
    if (done.current === key) return
    let task: { cancel: () => void } | null = null
    const timer = setTimeout(() => {
      // After running animations and touches finish, so a tap on next is not queued behind a read.
      task = InteractionManager.runAfterInteractions(() => {
        done.current = key
        void prefetchAdjacentMonths(queryClient, new Date(year, monthIndex, 1), householdId, timezone)
      })
    }, PREFETCH_IDLE_MS)
    return () => {
      clearTimeout(timer)
      task?.cancel()
    }
  }, [enabled, busy, householdId, timezone, year, monthIndex, queryClient])
}
