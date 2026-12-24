/** One event of a subscribed calendar, found again by the key its route carries. */
import type { ExternalEvent } from '../types'
import { parseIcsKey } from './key'
import type { IcsProvider } from './provider'

/**
 * How far an occurrence may be from the start in its key and still be the same one. A time without a zone is read in
 * the household's, so a zone change moves its instant (the key keeps the old one). Under the 23 hours between two days
 * of a daily series when the clocks go forward, so a cancelled day never shows the day beside it.
 */
export const MAX_SHIFT_MS = 22 * 60 * 60_000

/** The event `key` names, or the nearest occurrence of the same event when it has moved. Null when it is gone. */
export async function findIcsEvent(provider: Pick<IcsProvider, 'list'>, key: string): Promise<ExternalEvent | null> {
  const parts = parseIcsKey(key)
  if (!parts) return null
  const at = new Date(parts.startISO).getTime()
  const exact = (await provider.list({ start: new Date(at), end: new Date(at + 1) }, parts.sourceId)).find((e) => e.key === key)
  if (exact) return exact
  const distance = (e: ExternalEvent) => Math.abs(e.start.getTime() - at)
  const near = (await provider.list({ start: new Date(at - MAX_SHIFT_MS), end: new Date(at + MAX_SHIFT_MS + 1) }, parts.sourceId)).filter(
    (e) => e.sourceId === parts.sourceId && e.eventId === parts.uid && distance(e) <= MAX_SHIFT_MS
  )
  return near.reduce<ExternalEvent | null>((best, e) => (best && distance(best) <= distance(e) ? best : e), null)
}
