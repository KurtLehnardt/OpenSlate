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
import { useCallback, useMemo, useRef, useState } from 'react'
import { useQueries, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useFocusEffect } from 'expo-router'
import { useExternalRefresh } from '../../hooks/useExternalRefresh'
import { deviceTimeZone } from '../wallclock'
import { logError } from '../logger'
import { getRepos } from '../db/client'
import { deviceProvider } from './device/provider'
import { createIcsProvider, TOO_COMPLEX_MESSAGE } from './ics/provider'
import { createMealSeriesProvider } from './meals/provider'
import { collectEvents, isIncomplete, listFromProvider, mergeExternalEvents, shareExternalEvents } from './merge'
import { EXTERNAL_EVENTS_KEY, externalEventsKey, MAX_ANSWER_AGE_MS, POLL_INTERVAL_MS, PREFETCH_GC_TIME_MS, providerEventsKey } from './refresh'
import type { ExternalEvent, ExternalEventProvider } from './types'
import { calSpan, dayToken, rangeDays, traceWord } from '../calendar-trace'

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

/** Repeating meals (meal planner depth P7): read-only occurrences of meal_series, nothing written. */
export const mealSeriesProvider = createMealSeriesProvider({
  getHousehold: async () => {
    const household = await (await getRepos()).households.get()
    return household ? { id: household.id, timezone: household.timezone, settings: household.settings } : null
  },
  listSeries: async (householdId, from, to) => (await getRepos()).mealSeries.listRange(householdId, from, to),
})

export const EXTERNAL_PROVIDERS: ExternalEventProvider[] = [deviceProvider, icsProvider, mealSeriesProvider]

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

/** Which calendars a provider reads, and since when (epoch ms); 0 when that has not changed since it was first asked. */
export interface ProviderSelection {
  chosen: string
  since: number
}

/** Every provider's selection, after `previous`. One that cannot be read counts as unchanged. */
export async function readSelections(
  previous: readonly ProviderSelection[] | undefined,
  providers: readonly ExternalEventProvider[] = EXTERNAL_PROVIDERS
): Promise<ProviderSelection[]> {
  // The time before asking: the read of the events that the same change starts is newer than this.
  const at = Date.now()
  return Promise.all(
    providers.map(async (provider, i) => {
      const before = previous?.[i]
      try {
        const chosen = (await provider.selection?.()) ?? ''
        if (!before) return { chosen, since: 0 }
        return before.chosen === chosen ? before : { chosen, since: at }
      } catch {
        return before ?? { chosen: '', since: 0 }
      }
    })
  )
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
      const kind = traceWord(provider.kind)
      const done = calSpan('ext', { kind, origin: traceWord(origin), from: dayToken(range.start.toISOString()), days: rangeDays(range.start, range.end) })
      try {
        const events = await listFromProvider(provider, range)
        done({ kind, n: events.length })
        return events
      } catch (error) {
        done({ kind, failed: true })
        logError('external-calendar', error, { kind: provider.kind })
        throw error
      }
    },
    retry: false,
    gcTime: PREFETCH_GC_TIME_MS,
    // A read that finds the same events keeps the cached array, so the screen does not merge and draw them again.
    structuralSharing: (previous: unknown, next: unknown) => shareExternalEvents(previous, next as ExternalEvent[]),
  }
}

/**
 * The options the screen's observers use for one provider's range. With the default `staleTime` of 0 (the month on
 * screen) an observer that comes onto a range always reads it again. The split view's day pane passes
 * POLL_INTERVAL_MS, so when it joins an entry the month's observer read moments ago it does not read it again.
 * No placeholderData: useQueries gives each new key a new observer, so it would never see the previous range's
 * data (useExternalEvents keeps that itself, see createExternalCombine).
 */
export function screenProviderEventsQuery(provider: ExternalEventProvider, range: ExternalRange, staleTime = 0) {
  return { ...providerEventsQuery(provider, range), staleTime }
}

const NONE: ExternalEvent[] = []

/** The part of a provider query's result the merge reads. */
export interface ProviderListResult {
  data: ExternalEvent[] | undefined
  isPending: boolean
}

/**
 * The `combine` of one useExternalEvents instance: every provider's list, merged and sorted.
 *
 * When the range changes, useQueries builds a new observer for each new key (TanStack queriesObserver), and a new
 * observer has no previous data, so a query's placeholderData cannot carry the last range's events over. This
 * does instead: while `hold()` says the hook has a range, a provider whose query for the new range has no data
 * yet (still pending) keeps the list it gave for the last one. The month grid keeps the events it showed until
 * the new month answers, and the split view's day pane keeps the selected day's events when it moves from the
 * month's entries to the day's own. A provider whose read failed adds nothing, and nothing is held once the hook
 * has no range.
 *
 * The merge (a sort of the whole range) runs only when a provider's list changed, not on each fetch-state change
 * that makes TanStack call `combine` again. An empty list that becomes another empty list is no change, and a
 * revalidation that reads the same events keeps its cached array (shareExternalEvents), so neither runs it.
 */
export function createExternalCombine(hold: () => boolean): (results: readonly ProviderListResult[]) => ExternalEvent[] {
  const last: (ExternalEvent[] | undefined)[] = []
  let lastLists: ExternalEvent[][] | null = null
  let merged: ExternalEvent[] = NONE
  return (results) => {
    const keep = hold()
    const lists = results.map((r, i) => {
      if (r.data !== undefined) {
        last[i] = r.data
        return r.data
      }
      const held = last[i]
      if (keep && r.isPending && held !== undefined) return held
      last[i] = undefined
      return NONE
    })
    const previous = lastLists
    // Two empty lists are the same list (a provider with nothing to show answers a new [] each time).
    const changed = (list: ExternalEvent[], i: number) => list !== previous![i] && (list.length > 0 || previous![i].length > 0)
    if (previous === null || previous.length !== lists.length || lists.some(changed)) {
      const next = mergeExternalEvents(lists)
      merged = next.length === 0 ? NONE : next
      lastLists = lists
    }
    return merged
  }
}

/** What the providers' answers are worth: whether an empty list means that there is nothing. */
export interface ExternalStatus {
  /**
   * Some provider has not answered for this range yet, neither with events nor with a failure, or its answer is out of
   * date and is being read again.
   */
  pending: boolean
  /**
   * Events may be missing or out of date, because a calendar could not be read. It stays true while that calendar is
   * read again, until it answers, so that what the screen says about it does not come and go with each poll.
   */
  partial: boolean
}

/** What useExternalEvents reads with its `status` option. */
export interface ExternalStatusResult extends ExternalStatus {
  events: ExternalEvent[]
}

/** The part of a provider query's result the status reads. */
export interface ProviderStatusResult extends ProviderListResult {
  isError: boolean
  isFetching: boolean
  dataUpdatedAt: number
}

/** What decides whether an answer is out of date. */
export interface Asked {
  /** False when nothing is polled: then a change brings a new read, and an answer does not age. */
  polled: boolean
  /** By provider: since when it reads the calendars it reads now (ProviderSelection). */
  since: readonly number[]
}

/**
 * `merge` (createExternalCombine) and the ExternalStatus of what it merged. The same object is given until a part of it
 * changes. An answer is out of date when it is older than MAX_ANSWER_AGE_MS, or from before a calendar was turned on or
 * off. A read that fails keeps the events of the one before, and counts once those are out of date, or at once when no
 * poll will follow. An answer that is not being read again is what there is.
 */
export function createExternalStatusCombine(
  merge: (results: readonly ProviderListResult[]) => ExternalEvent[],
  now: () => number = Date.now
): (results: readonly ProviderStatusResult[], asked: Asked) => ExternalStatusResult {
  /** By provider: whether its last read left something out. */
  const unread: boolean[] = []
  let last: ExternalStatusResult = { events: NONE, pending: true, partial: false }
  return (results, { polled, since }) => {
    const events = merge(results)
    let pending = false
    results.forEach(({ data, isPending, isError, isFetching, dataUpdatedAt }, i) => {
      const old = dataUpdatedAt < (since[i] ?? 0) || (polled && now() - dataUpdatedAt > MAX_ANSWER_AGE_MS)
      if (data !== undefined) unread[i] = isIncomplete(data) || (isError && (old || !polled))
      else if (!isPending) unread[i] = true
      if (isPending || (isFetching && old)) pending = true
    })
    const partial = unread.some(Boolean)
    if (events !== last.events || pending !== last.pending || partial !== last.partial) last = { events, pending, partial }
    return last
  }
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

/** The queries useExternalEvents observes: one per provider for `range`, or one disabled query each without a range. */
export function externalEventsQueries(
  range: ExternalRange | null,
  staleTime = 0,
  providers: readonly ExternalEventProvider[] = EXTERNAL_PROVIDERS
) {
  return providers.map((provider) =>
    range
      ? screenProviderEventsQuery(provider, range, staleTime)
      : {
          queryKey: ['external-events', 'none', provider.kind],
          queryFn: async (): Promise<ExternalEvent[]> => [],
          enabled: false,
          retry: false,
          staleTime,
        }
  )
}

const refreshing = new WeakMap<QueryClient, Promise<unknown>>()

/**
 * Reads every external query on screen again. Each screen that is mounted listens for the app coming to the
 * front, and a second refetch would cancel the first and read the calendars again, so what is asked in one turn
 * of the event loop is one read.
 */
function refetchExternalEvents(queryClient: QueryClient): Promise<unknown> {
  let pending = refreshing.get(queryClient)
  if (!pending) {
    pending = queryClient.refetchQueries({ queryKey: [EXTERNAL_EVENTS_KEY], type: 'active' })
    refreshing.set(queryClient, pending)
    queueMicrotask(() => refreshing.delete(queryClient))
  }
  return pending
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
 * `staleTime` is how old an entry may be before an observer coming onto it
 * reads it again (see screenProviderEventsQuery). While a new range is being
 * read, each provider's events for the last range are kept (createExternalCombine). `status` fills the result's
 * `status`; left out, the caller is not drawn again for it. With it, a screen that comes back into view reads again
 * what is as old as a poll: nothing polled while it was away. And what could not be read is tried again as often as a
 * poll, also when no provider is active.
 */
export function useExternalEvents(
  range: ExternalRange | null,
  options: { poll?: boolean; staleTime?: number; status?: boolean } = {}
): { events: ExternalEvent[]; refresh: () => Promise<unknown>; status?: ExternalStatus; expired?: () => boolean } {
  const queryClient = useQueryClient()
  // Under the external events key, so the foreground and permission handlers that invalidate it ask again.
  const { data: active = false } = useQuery({
    queryKey: [EXTERNAL_EVENTS_KEY, 'active'],
    queryFn: () => anyProviderActive(),
  })
  const poll = (options.poll ?? true) && active
  // Read by the combine, which TanStack also calls outside render (when a query answers).
  const hasRange = useRef(range !== null)
  hasRange.current = range !== null
  const wantStatus = options.status === true
  // Asked again with the events, when a table that decides about them changes.
  const { data: selections } = useQuery({
    queryKey: [EXTERNAL_EVENTS_KEY, 'selection'],
    queryFn: ({ queryKey }) => readSelections(queryClient.getQueryData<ProviderSelection[]>(queryKey)),
    enabled: wantStatus,
    // Without `status` the caller is not drawn again for what another screen asked.
    notifyOnChangeProps: wantStatus ? undefined : [],
  })
  const [merge] = useState(() => createExternalCombine(() => hasRange.current))
  const [withStatus] = useState(() => createExternalStatusCombine(merge))
  // A new function only when what decides changes: TanStack then combines again.
  const combine = useMemo((): ((results: readonly ProviderStatusResult[]) => ExternalEvent[] | ExternalStatusResult) => {
    if (!wantStatus) return merge
    const asked = { polled: poll, since: selections?.map((s) => s.since) ?? [] }
    return (results) => withStatus(results, asked)
  }, [wantStatus, merge, withStatus, poll, selections])
  const results = useQueries({ queries: externalEventsQueries(range, options.staleTime), combine })
  const refresh = useCallback(
    () => (range ? refetchExternalEvents(queryClient) : Promise.resolve()),
    [queryClient, range]
  )
  const unread = !Array.isArray(results) && results.partial
  useExternalRefresh(refresh, range !== null && (poll || unread))
  const catchUp = wantStatus && poll
  useFocusEffect(
    useCallback(() => {
      if (!catchUp || !range) return
      const due = Date.now() - POLL_INTERVAL_MS
      const queries = queryClient.getQueryCache().findAll({ queryKey: externalEventsKey(range), fetchStatus: 'idle' })
      if (queries.some(({ state }) => state.data !== undefined && state.dataUpdatedAt <= due)) void refresh()
    }, [catchUp, range, queryClient, refresh])
  )
  // Polls that fail say so only when they come round: a screen that has a clock can ask in between.
  const expired = useCallback(() => {
    if (!poll || !range) return false
    const oldest = Date.now() - MAX_ANSWER_AGE_MS
    const queries = queryClient.getQueryCache().findAll({ queryKey: externalEventsKey(range) })
    return queries.some(({ state }) => state.status === 'error' && state.data !== undefined && state.dataUpdatedAt < oldest)
  }, [poll, range, queryClient])
  const noRange = range === null
  return useMemo(() => {
    if (Array.isArray(results)) return { events: results, refresh }
    const { events, ...status } = results
    // Nothing is asked, so nothing is missing.
    return { events, refresh, status: noRange ? { pending: false, partial: false } : status, expired }
  }, [results, refresh, noRange, expired])
}
