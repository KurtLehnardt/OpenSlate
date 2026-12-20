/**
 * The registry of outside calendar sources and the hook the calendar views use.
 *
 * Add a provider to EXTERNAL_PROVIDERS and its events are merged in; a provider
 * that fails is left out and never takes the others down (lib/external-calendar/merge.ts).
 */
import { useQuery } from '@tanstack/react-query'
import { getRepos } from '../db/client'
import { deviceTimeZone } from '../wallclock'
import { createIcsProvider } from './ics/provider'
import { loadExternalEvents } from './collect'
import type { ExternalEvent, ExternalEventProvider } from './types'

/** iCal subscriptions (Settings, Calendars). */
export const icsProvider = createIcsProvider({
  getContext: async () => {
    const household = await (await getRepos()).households.get()
    // All-day events sit on whole days of the calendar the iPad shows (the device zone), as the other providers' do.
    return household ? { householdId: household.id, timezone: household.timezone, allDayZone: deviceTimeZone() } : null
  },
  list: async (householdId) => (await getRepos()).icsSubscriptions.list(householdId),
  loadCache: async (id) => (await getRepos()).icsSubscriptions.loadCache(id),
})

export const EXTERNAL_PROVIDERS: ExternalEventProvider[] = [icsProvider]

export interface ExternalRange {
  start: Date
  end: Date
}

/**
 * Subscribed events overlapping `range`, from every provider. Pass null while the
 * range is not known yet (no household). Refreshed when a subscription or its feed
 * changes (the 'external-events' query key, see hooks/useLocalInvalidation.ts).
 */
const NONE: ExternalEvent[] = []

export function useExternalEvents(range: ExternalRange | null): { events: ExternalEvent[]; refresh: () => Promise<unknown>; refreshing: boolean } {
  const { data, refetch, isRefetching } = useQuery({
    queryKey: range ? ['external-events', range.start.getTime(), range.end.getTime()] : ['external-events', 'none'],
    queryFn: async (): Promise<ExternalEvent[]> => (await loadExternalEvents(EXTERNAL_PROVIDERS, range!)).events,
    enabled: range !== null,
    placeholderData: (previous) => previous,
  })
  return { events: data ?? NONE, refresh: refetch, refreshing: isRefetching }
}
