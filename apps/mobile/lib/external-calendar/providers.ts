/**
 * The registry of external event providers and the hook the calendar views
 * read them through. Adding a provider (the ICS subscriptions, say) is one
 * entry in EXTERNAL_PROVIDERS; nothing else here changes.
 */
import { useQuery } from '@tanstack/react-query'
import { useExternalRefresh } from '../../hooks/useExternalRefresh'
import { logError } from '../logger'
import { deviceProvider } from './device/provider'
import { collectEvents } from './merge'
import { externalEventsKey } from './refresh'
import type { ExternalEvent, ExternalEventProvider } from './types'

export const EXTERNAL_PROVIDERS: ExternalEventProvider[] = [deviceProvider]

export interface ExternalRange {
  start: Date
  end: Date
}

/** The merged events of every provider for `range`. A failing provider is logged and skipped. */
export function listExternalEvents(
  range: ExternalRange,
  providers: readonly ExternalEventProvider[] = EXTERNAL_PROVIDERS
): Promise<ExternalEvent[]> {
  return collectEvents(providers, range, (kind, error) => logError('external-calendar', error, { kind }))
}

const NONE: ExternalEvent[] = []

/**
 * The external events of the visible range, merged and sorted, read live. They
 * read again when the range or the settings change, when the app returns to
 * the foreground and every five minutes while the screen is visible. Pass
 * `null` to read nothing.
 */
export function useExternalEvents(range: ExternalRange | null): {
  events: ExternalEvent[]
  refresh: () => Promise<unknown>
  refreshing: boolean
} {
  const { data, refetch, isRefetching } = useQuery({
    queryKey: range ? externalEventsKey(range) : ['external-events', 'none'],
    queryFn: () => listExternalEvents(range!),
    enabled: range !== null,
    placeholderData: (previous) => previous,
  })
  useExternalRefresh(refetch, range !== null)
  return { events: data ?? NONE, refresh: refetch, refreshing: isRefetching }
}
