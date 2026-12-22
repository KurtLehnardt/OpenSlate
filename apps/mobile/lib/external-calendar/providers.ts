/**
 * The registry of external event providers and the hook the calendar views
 * read them through.
 *
 * The seam (types.ts): an `ExternalEventProvider` has a `kind`, a
 * `list(range)` that reads its events live for the range the screen shows
 * (never copying them into SQLite) and, optionally, a `routeFor(event)` that
 * names the screen that opens an event when it is tapped, and an optional
 * `isActive()` that says whether it can produce events at all (the device
 * provider is inactive without calendar access). The hook polls only while at
 * least one provider is active, so a second provider polls independently of
 * EventKit permission. It returns `ExternalEvent`s, whose `key` is unique per
 * occurrence. See types.ts for the all-day convention every provider follows.
 *
 * To add a provider (the ICS subscriptions, say): add its `kind` to
 * `ExternalSourceKind` in types.ts, implement `ExternalEventProvider`, and add
 * it to `EXTERNAL_PROVIDERS` below. Nothing else changes: each provider is
 * its own query, so a slow or failing one never holds up the others, a
 * provider that does not answer in `PROVIDER_TIMEOUT_MS` is given up on, and
 * the views open an event through its own provider's `routeFor`.
 */
import { useCallback, useMemo } from 'react'
import { useQueries, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useExternalRefresh } from '../../hooks/useExternalRefresh'
import { deviceTimeZone } from '../wallclock'
import { logError } from '../logger'
import { getRepos } from '../db/client'
import { deviceProvider } from './device/provider'
import { createIcsProvider, TOO_COMPLEX_MESSAGE } from './ics/provider'
import { collectEvents, listFromProvider, mergeExternalEvents } from './merge'
import { EXTERNAL_EVENTS_KEY, POLL_INTERVAL_MS, PREFETCH_GC_TIME_MS, providerEventsKey } from './refresh'
import type { ExternalEvent, ExternalEventProvider } from './types'
import { calSpan, dayToken, rangeDays } from '../calendar-trace'

/** iCal subscriptions (Settings, Calendar subscriptions). */
export const icsProvider = createIcsProvider({
  getContext: async () => {
    const household = await (await getRepos()).households.get()
    // All-day events sit on whole days of the calendar the iPad shows (the device zone), as the device provider's do.
    return household ? { householdId: household.id, timezone: household.timezone, allDayZone: deviceTimeZone() } : null
  },
  list: async (householdId) => (await getRepos()).icsSubscriptions.list(householdId),
  loadCache: async (id) => (await getRepos()).icsSubscriptions.loadCache(id),
  onTooComplex: async (id) => (await getRepos()).icsSubscriptions.saveError(id, TOO_COMPLEX_MESSAGE),
})

export const EXTERNAL_PROVIDERS: ExternalEventProvider[] = [deviceProvider, icsProvider]

export interface ExternalRange {
  start: Date
  end: Date
}

/** The merged events of every provider for `range`. A failing or hung provider is logged and skipped. */
export function listExternalEvents(
  range: ExternalRange,
  providers: readonly ExternalEventProvider[] = EXTERNAL_PROVIDERS
): Promise<ExternalEvent[]> {
  return collectEvents(providers, range, (kind, error) => logError('external-calendar', error, { kind }))
}

/** The screen that opens `event`, from the provider it came from, or null when that provider has none. */
export function routeForExternalEvent(
  event: ExternalEvent,
  providers: readonly ExternalEventProvider[] = EXTERNAL_PROVIDERS
): string | null {
  return providers.find((p) => p.kind === event.sourceKind)?.routeFor?.(event) ?? null
}

/** True when at least one provider is active. A provider whose check fails counts as inactive. */
export async function anyProviderActive(providers: readonly ExternalEventProvider[] = EXTERNAL_PROVIDERS): Promise<boolean> {
  const answers = await Promise.all(
    providers.map(async (p) => {
      try {
        return p.isActive ? await p.isActive() : true
      } catch {
        return false
      }
    })
  )
  return answers.some(Boolean)
}

/**
 * One provider's query for `range`: the hook reads it and the calendar prefetches it
 * (prefetchExternalEvents) under the same key, so a prefetched month shows at once.
 * Staleness is set by each caller: the screen's observer always revalidates (staleTime 0),
 * the prefetch skips a month read within the poll interval.
 */
export function providerEventsQuery(provider: ExternalEventProvider, range: ExternalRange, origin: 'view' | 'prefetch' = 'view') {
  return {
    queryKey: providerEventsKey(range, provider.kind),
    queryFn: async (): Promise<ExternalEvent[]> => {
      // `origin` labels the read in the calendar trace only; it is not part of the key.
      const done = calSpan('ext', { kind: provider.kind, origin, from: dayToken(range.start.toISOString()), days: rangeDays(range.start, range.end) })
      try {
        const events = await listFromProvider(provider, range)
        done({ kind: provider.kind, n: events.length })
        return events
      } catch (error) {
        done({ kind: provider.kind, failed: true })
        logError('external-calendar', error, { kind: provider.kind })
        throw error
      }
    },
    retry: false,
    gcTime: PREFETCH_GC_TIME_MS,
  }
}

/** The options the screen's observer uses for one provider's range: it always revalidates, and keeps the previous month's data while the next loads. */
export function screenProviderEventsQuery(provider: ExternalEventProvider, range: ExternalRange) {
  return { ...providerEventsQuery(provider, range), staleTime: 0, placeholderData: (previous: ExternalEvent[] | undefined) => previous }
}

const NONE: ExternalEvent[] = []

/** Merging the per-provider results; a provider without data yet (or one that failed) adds nothing. TanStack keeps the result's identity while it is deep-equal. */
const combineLists = (results: readonly { data: ExternalEvent[] | undefined }[]): ExternalEvent[] => {
  const merged = mergeExternalEvents(results.map((r) => r.data ?? NONE))
  return merged.length === 0 ? NONE : merged
}

/**
 * Read every provider's events for `range` into the query cache ahead of time
 * (the months either side of the one on screen). A range already cached and
 * fresh is not read again. Never rejects: a failing provider is logged by its query.
 */
export async function prefetchExternalEvents(
  queryClient: QueryClient,
  range: ExternalRange,
  providers: readonly ExternalEventProvider[] = EXTERNAL_PROVIDERS
): Promise<void> {
  await Promise.all(providers.map((provider) => queryClient.prefetchQuery({
    ...providerEventsQuery(provider, range, 'prefetch'),
    staleTime: POLL_INTERVAL_MS,
  })))
}

/**
 * The external events of the visible range, merged and sorted, read live. They
 * read again when the range or the settings change, and, when `poll` is true,
 * when the app returns to the foreground and every five minutes while the
 * screen is visible, but only while some provider says it is active (see
 * `isActive` in types.ts), so nothing runs in the background when nothing can
 * produce events. Pass `poll: false` to leave polling to another instance of
 * the hook on the same screen: `refresh` reads every external query that is
 * on screen, so one instance is enough. Pass a `null` range to read nothing.
 */
export function useExternalEvents(
  range: ExternalRange | null,
  options: { poll?: boolean } = {}
): { events: ExternalEvent[]; refresh: () => Promise<unknown> } {
  const queryClient = useQueryClient()
  // Under the external events key, so the foreground and permission handlers that invalidate it ask again.
  const { data: active = false } = useQuery({
    queryKey: [EXTERNAL_EVENTS_KEY, 'active'],
    queryFn: () => anyProviderActive(),
  })
  const poll = (options.poll ?? true) && active
  const results = useQueries({
    queries: EXTERNAL_PROVIDERS.map((provider) =>
      range
        ? screenProviderEventsQuery(provider, range)
        : {
            queryKey: ['external-events', 'none', provider.kind],
            queryFn: async (): Promise<ExternalEvent[]> => [],
            enabled: false,
            retry: false,
            placeholderData: (previous: ExternalEvent[] | undefined) => previous,
          }
    ),
    combine: combineLists,
  })
  const refresh = useCallback(
    () => (range ? queryClient.refetchQueries({ queryKey: [EXTERNAL_EVENTS_KEY], type: 'active' }) : Promise.resolve()),
    [queryClient, range]
  )
  useExternalRefresh(refresh, range !== null && poll)
  return useMemo(() => ({ events: results, refresh }), [results, refresh])
}
