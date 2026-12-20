/**
 * The registry of outside calendar sources and the hook the calendar views use.
 *
 * Add a provider to EXTERNAL_PROVIDERS and its events are merged in; a provider
 * that fails is left out and never takes the others down (lib/external-calendar/merge.ts).
 */
import { useQuery } from '@tanstack/react-query'
import { getRepos } from '../db/client'
import { createIcsProvider } from './ics/provider'
import { loadExternalEvents } from './merge'
import type { ExternalEvent, ExternalEventProvider } from './types'

/** iCal subscriptions (Settings, Calendars). */
export const icsProvider: ExternalEventProvider = createIcsProvider({
  getContext: async () => {
    const household = await (await getRepos()).households.get()
    return household ? { householdId: household.id, timezone: household.timezone } : null
  },
  listWithCache: async (householdId) => (await getRepos()).icsSubscriptions.listWithCache(householdId),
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
export function useExternalEvents(range: ExternalRange | null) {
  return useQuery({
    queryKey: ['external-events', range?.start.toISOString() ?? null, range?.end.toISOString() ?? null],
    queryFn: async (): Promise<ExternalEvent[]> => (await loadExternalEvents(EXTERNAL_PROVIDERS, range!)).events,
    enabled: range !== null,
    placeholderData: (previous) => previous,
  })
}
