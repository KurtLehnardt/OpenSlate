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

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i])

/** True when two events read the same: every field, Dates by their instant. */
export function sameExternalEvent(a: ExternalEvent, b: ExternalEvent): boolean {
  return (
    a.key === b.key &&
    a.sourceKind === b.sourceKind &&
    a.sourceId === b.sourceId &&
    a.sourceName === b.sourceName &&
    a.eventId === b.eventId &&
    a.title === b.title &&
    a.start.getTime() === b.start.getTime() &&
    a.end.getTime() === b.end.getTime() &&
    a.allDay === b.allDay &&
    a.location === b.location &&
    a.notes === b.notes &&
    a.color === b.color &&
    (a.swatch ?? null) === (b.swatch ?? null) &&
    a.readOnly === b.readOnly &&
    sameIds(a.memberIds, b.memberIds)
  )
}

/**
 * A provider's new list, or the old one when they read the same (TanStack's structuralSharing). Its default,
 * replaceEqualDeep, never keeps a list of events because a Date is not a plain object, so every revalidation of an
 * unchanged range gave the screen a new array, and the merge and the views' pass ran again for nothing (#270).
 */
export function shareExternalEvents(previous: unknown, next: ExternalEvent[]): ExternalEvent[] {
  if (!Array.isArray(previous) || previous.length !== next.length) return next
  const old = previous as ExternalEvent[]
  return next.every((e, i) => sameExternalEvent(old[i], e)) ? old : next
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
