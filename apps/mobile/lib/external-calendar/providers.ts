/**
 * The registry of external event providers and the hook the calendar views
 * read them through.
 *
 * The seam (types.ts): an `ExternalEventProvider` has a `kind`, a
 * `list(range)` that reads its events live for the range the screen shows
 * (never copying them into SQLite) and, optionally, a `routeFor(event)` that
 * names the screen that opens an event when it is tapped. It returns
 * `ExternalEvent`s, whose `key` is unique per occurrence.
 *
 * To add a provider (the ICS subscriptions, say): add its `kind` to
 * `ExternalSourceKind` in types.ts, implement `ExternalEventProvider`, and add
 * it to `EXTERNAL_PROVIDERS` below. Nothing else changes: each provider is
 * its own query, so a slow or failing one never holds up the others, a
 * provider that does not answer in `PROVIDER_TIMEOUT_MS` is given up on, and
 * the views open an event through its own provider's `routeFor`.
 */
import { useCallback, useMemo } from 'react'
import { useQueries, useQueryClient } from '@tanstack/react-query'
import { useExternalRefresh } from '../../hooks/useExternalRefresh'
import { logError } from '../logger'
import { deviceProvider } from './device/provider'
import { collectEvents, listFromProvider, mergeExternalEvents } from './merge'
import { externalEventsKey, providerEventsKey } from './refresh'
import type { ExternalEvent, ExternalEventProvider } from './types'

export const EXTERNAL_PROVIDERS: ExternalEventProvider[] = [deviceProvider]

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

const NONE: ExternalEvent[] = []

/** Merging the per-provider results; a provider without data yet (or one that failed) adds nothing. */
const combineLists = (results: readonly { data: ExternalEvent[] | undefined }[]): ExternalEvent[] => {
  const merged = mergeExternalEvents(results.map((r) => r.data ?? NONE))
  return merged.length === 0 ? NONE : merged
}

/**
 * The external events of the visible range, merged and sorted, read live. They
 * read again when the range or the settings change, and, when `poll` is true,
 * when the app returns to the foreground and every five minutes while the
 * screen is visible. Pass `poll: false` while nothing can produce events (for
 * example the calendar permission was never granted), so nothing runs in the
 * background. Pass a `null` range to read nothing.
 */
export function useExternalEvents(
  range: ExternalRange | null,
  options: { poll?: boolean } = {}
): { events: ExternalEvent[]; refresh: () => Promise<unknown> } {
  const poll = options.poll ?? true
  const queryClient = useQueryClient()
  const results = useQueries({
    queries: EXTERNAL_PROVIDERS.map((provider) => ({
      queryKey: range ? providerEventsKey(range, provider.kind) : ['external-events', 'none', provider.kind],
      queryFn: async () => {
        try {
          return await listFromProvider(provider, range!)
        } catch (error) {
          logError('external-calendar', error, { kind: provider.kind })
          throw error
        }
      },
      enabled: range !== null,
      retry: false,
      placeholderData: (previous: ExternalEvent[] | undefined) => previous,
    })),
    combine: combineLists,
  })
  const refresh = useCallback(
    () => (range ? queryClient.refetchQueries({ queryKey: externalEventsKey(range) }) : Promise.resolve()),
    [queryClient, range]
  )
  useExternalRefresh(refresh, range !== null && poll)
  return useMemo(() => ({ events: results, refresh }), [results, refresh])
}
