/**
 * The last events of the calendars of the device and of the subscriptions, for the writer of the widgets' file alone. A
 * ticked chore writes the file again, but it must not read EventKit or expand the subscriptions again, which takes long on
 * the JavaScript thread (as hooks/useLocalInvalidation.ts has it for the screens, PR #332).
 *
 * It holds family data, so ./triggers.ts empties it when the app leaves the screen, when a backup, a restore, an erase or a
 * join begins and when all data was replaced. Then an answer that is still on its way is not kept either.
 */
import { isIncomplete } from '../external-calendar/merge'
import { POLL_INTERVAL_MS } from '../external-calendar/refresh'
import type { ExternalEvent, ExternalEventProvider, ExternalSourceKind } from '../external-calendar/types'

export interface CalendarMemory {
  /**
   * `provider`, which answers from the memory when it has answered for the same `key` within one poll. The key has to name
   * the days and every setting that the answer depends on. An answer without some calendar is not kept.
   */
  remembering(provider: ExternalEventProvider, key: string): ExternalEventProvider
  forget(): void
}

export function createCalendarMemory(now: () => number = () => Date.now()): CalendarMemory {
  let kept = new Map<ExternalSourceKind, { key: string; at: number; events: ExternalEvent[] }>()
  return {
    remembering: (provider, key) => ({
      ...provider,
      async list(range) {
        const old = kept.get(provider.kind)
        const at = now()
        if (old?.key === key && at >= old.at && at - old.at < POLL_INTERVAL_MS) return old.events
        const into = kept
        const events = await provider.list(range)
        // After `forget` this is a map that nobody reads.
        if (isIncomplete(events)) into.delete(provider.kind)
        else into.set(provider.kind, { key, at, events })
        return events
      },
    }),
    forget: () => void (kept = new Map()),
  }
}
