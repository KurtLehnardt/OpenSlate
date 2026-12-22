import { useEffect, useRef } from 'react'
import { InteractionManager } from 'react-native'
import { useIsFetching, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useHousehold } from '../contexts/HouseholdContext'
import { adjacentMonthQueryRanges, wallClockRange } from '../lib/calendar-layout'
import { EXTERNAL_PROVIDERS, prefetchExternalEvents } from '../lib/external-calendar/providers'
import { EXTERNAL_EVENTS_KEY, POLL_INTERVAL_MS, PREFETCH_GC_TIME_MS } from '../lib/external-calendar/refresh'
import type { ExternalEventProvider } from '../lib/external-calendar/types'
import { eventsQueryOptions } from './queries/useEventsQuery'
import { calSpan, calTrace, monthToken, watchJsStalls } from '../lib/calendar-trace'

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
  providers: readonly ExternalEventProvider[] = EXTERNAL_PROVIDERS,
  isCurrent: () => boolean = () => true
): Promise<void> {
  // One month at a time, the next first: ICS expansion is synchronous (up to 1.5 s a read on the JS thread), so two at once would block longer.
  // Skipped while read within the poll interval. Stops between months once `isCurrent` says the screen moved on.
  const [previous, next] = adjacentMonthQueryRanges(month)
  const order = [
    { range: next, month: new Date(month.getFullYear(), month.getMonth() + 1, 1) },
    { range: previous, month: new Date(month.getFullYear(), month.getMonth() - 1, 1) },
  ]
  // Calendar trace: the whole prefetch, each month it read, and any JS stall while it runs.
  const done = calSpan('prefetch', { month: monthToken(month.getFullYear(), month.getMonth()) })
  watchJsStalls()
  let read = 0
  try {
    for (const { range, month: neighbour } of order) {
      if (!isCurrent()) return
      const monthStart = Date.now()
      const reads: Promise<void>[] = [queryClient.prefetchQuery(eventsQueryOptions(householdId, timezone, range.start, range.end, 'prefetch'))]
      const external = wallClockRange(range, timezone)
      if (external) reads.push(prefetchExternalEvents(queryClient, external, providers))
      await Promise.all(reads)
      read += 1
      calTrace('prefetch.month', { month: monthToken(neighbour.getFullYear(), neighbour.getMonth()), ms: Date.now() - monthStart })
    }
  } finally {
    done({ months: read, stopped: read < 2 })
  }
}

const isCalendarQuery = (key: readonly unknown[]) => key[0] === 'events' || key[0] === EXTERNAL_EVENTS_KEY

/**
 * While the month view shows `month`, prefetch the months either side once the
 * visible month has been read, so moving to the next or previous month shows
 * its events at once instead of waiting for SQLite and EventKit. It waits until
 * no calendar query is running and the screen has been idle a moment, so it
 * never competes with the month on screen. Each month's neighbours are read
 * once per visit and again every ~40 min while it stays on screen; a neighbour invalidated later (a write, a settings change)
 * is read again when it comes on screen, as any month is.
 */
export function usePrefetchAdjacentMonths(month: Date, enabled: boolean): void {
  const queryClient = useQueryClient()
  const { household, timezone } = useHousehold()
  const householdId = household?.id
  const busy = useIsFetching({ predicate: (q) => isCalendarQuery(q.queryKey) }) > 0
  const year = month.getFullYear()
  const monthIndex = month.getMonth()
  const done = useRef<{ key: string; at: number } | null>(null)
  // Bumped on a month or household change only (not in the effect cleanup: the prefetch's own reads flip `busy`, which would abort every second month).
  const token = useRef(0)
  const viewKey = `${householdId}|${timezone}|${year}-${monthIndex}`
  useEffect(() => {
    token.current += 1
  }, [viewKey])

  useEffect(() => {
    if (!enabled || busy || !householdId || !timezone) return
    const key = `${householdId}|${timezone}|${year}-${monthIndex}`
    // Read again about 5 min before the neighbours would be dropped from the cache, so a display left on one month keeps them.
    if (done.current?.key === key && Date.now() - done.current.at < PREFETCH_GC_TIME_MS - POLL_INTERVAL_MS) return
    let task: { cancel: () => void } | null = null
    const timer = setTimeout(() => {
      // After running animations and touches finish, so a tap on next is not queued behind a read.
      task = InteractionManager.runAfterInteractions(() => {
        done.current = { key, at: Date.now() }
        const mine = token.current
        void prefetchAdjacentMonths(queryClient, new Date(year, monthIndex, 1), householdId, timezone, undefined, () => token.current === mine)
      })
    }, PREFETCH_IDLE_MS)
    return () => {
      clearTimeout(timer)
      task?.cancel()
    }
  }, [enabled, busy, householdId, timezone, year, monthIndex, queryClient])
}
