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

/**
 * The events of every provider for `range`, merged. A provider that throws
 * contributes nothing (and is reported to `onError`); the others still show.
 */
export async function collectEvents(
  providers: readonly ExternalEventProvider[],
  range: { start: Date; end: Date },
  onError?: (kind: ExternalSourceKind, error: unknown) => void
): Promise<ExternalEvent[]> {
  const results = await Promise.allSettled(providers.map((p) => p.list(range)))
  const lists: ExternalEvent[][] = []
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') lists.push(result.value)
    else onError?.(providers[i].kind, result.reason)
  })
  return mergeExternalEvents(lists)
}
