import type { ExternalEvent, ExternalEventProvider, ExternalSourceKind } from './types'

/** True when the event overlaps [range.start, range.end); a zero-length event counts when it starts inside. */
function overlapsRange(e: ExternalEvent, range: { start: Date; end: Date }): boolean {
  const start = e.start.getTime()
  const end = e.end.getTime()
  if (!(start < range.end.getTime())) return false
  return end > range.start.getTime() || (end === start && start >= range.start.getTime())
}

/**
 * Asks every provider for the window and merges the answers, sorted by start
 * then key. A provider that throws is left out and reported in `failed`; it never
 * takes the others down.
 */
export async function loadExternalEvents(
  providers: readonly ExternalEventProvider[],
  range: { start: Date; end: Date }
): Promise<{ events: ExternalEvent[]; failed: ExternalSourceKind[] }> {
  const settled = await Promise.allSettled(providers.map((p) => p.list(range)))
  const events: ExternalEvent[] = []
  const failed: ExternalSourceKind[] = []
  settled.forEach((r, i) => {
    if (r.status === 'fulfilled') events.push(...r.value.filter((e) => overlapsRange(e, range)))
    else failed.push(providers[i].kind)
  })
  events.sort((a, b) => a.start.getTime() - b.start.getTime() || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  return { events, failed }
}
