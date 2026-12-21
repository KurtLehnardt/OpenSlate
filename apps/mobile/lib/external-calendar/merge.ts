/**
 * Merging the events of every provider. Pure, so it is unit-testable under
 * plain node.
 */
import type { ExternalEvent, ExternalEventProvider, ExternalSourceKind } from './types'

/** One list: sorted by start (then key), with a repeated key kept once. */
export function mergeExternalEvents(lists: readonly (readonly ExternalEvent[])[]): ExternalEvent[] {
  const seen = new Set<string>()
  const out: ExternalEvent[] = []
  for (const list of lists) {
    for (const event of list) {
      if (seen.has(event.key)) continue
      seen.add(event.key)
      out.push(event)
    }
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime() || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

const NONE: ExternalEvent[] = []

/**
 * A merge for the per-provider results of one hook instance that hands back
 * the same array while every provider's list is the same object as last time.
 *
 * When the visible month changes, each provider's query shows its previous
 * list (placeholderData) until the new range is read. Merging those unchanged
 * lists again gave a new array, so the screen and the month grid redid every
 * event's time zone conversion for the old month's events before the new ones
 * had arrived. Returning the previous result keeps that pass from running.
 * A provider without data yet (undefined) adds nothing. No events at all is
 * always the same empty array.
 */
export function createMergeMemo(): (lists: readonly (readonly ExternalEvent[] | undefined)[]) => ExternalEvent[] {
  let lastLists: readonly (readonly ExternalEvent[] | undefined)[] | null = null
  let lastMerged: ExternalEvent[] = NONE
  return (lists) => {
    const previous = lastLists
    if (previous && previous.length === lists.length && lists.every((list, i) => list === previous[i])) return lastMerged
    lastLists = [...lists]
    const merged = mergeExternalEvents(lists.map((list) => list ?? NONE))
    lastMerged = merged.length === 0 ? NONE : merged
    return lastMerged
  }
}

/** How long one provider may take before its events are given up on, so a hung one cannot hold up the rest. */
export const PROVIDER_TIMEOUT_MS = 10_000

/**
 * One provider's events. A synchronous throw becomes a rejection, and a
 * provider that does not answer within `timeoutMs` rejects too.
 */
export function listFromProvider(
  provider: ExternalEventProvider,
  range: { start: Date; end: Date },
  timeoutMs: number = PROVIDER_TIMEOUT_MS
): Promise<ExternalEvent[]> {
  return new Promise<ExternalEvent[]>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`The ${provider.kind} calendar did not answer within ${Math.round(timeoutMs / 1000)} seconds.`)),
      timeoutMs
    )
    Promise.resolve()
      .then(() => provider.list(range))
      .then(
        (events) => {
          clearTimeout(timer)
          resolve(events)
        },
        (error) => {
          clearTimeout(timer)
          reject(error)
        }
      )
  })
}

/**
 * The events of every provider for `range`, merged. A provider that throws,
 * hangs or fails to answer contributes nothing (and is reported to
 * `onError`); the others still show.
 */
export async function collectEvents(
  providers: readonly ExternalEventProvider[],
  range: { start: Date; end: Date },
  onError?: (kind: ExternalSourceKind, error: unknown) => void,
  timeoutMs: number = PROVIDER_TIMEOUT_MS
): Promise<ExternalEvent[]> {
  const results = await Promise.allSettled(providers.map((p) => listFromProvider(p, range, timeoutMs)))
  const lists: ExternalEvent[][] = []
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') lists.push(result.value)
    else onError?.(providers[i].kind, result.reason)
  })
  return mergeExternalEvents(lists)
}
