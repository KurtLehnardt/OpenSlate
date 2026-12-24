/**
 * What the data-flow contracts share: which changed rows need an announcement on the change bus, and a
 * recorder of what the bus delivered.
 */
import { ALL_TABLES, ICS_STATUS_TABLE, subscribe } from '../../lib/db/bus'
import { SYNC_DEVICE_TABLES } from '../../lib/db/migrations'
import type { Write } from '../harness/sql-recorder'

/** Tables no screen reads: the log household sync pushes from, and sync's own records. */
const BOOKKEEPING: ReadonlySet<string> = new Set(['change_log', ...SYNC_DEVICE_TABLES])

/** kv entries no screen reads from the bus: sync's cursors and state, and the version stamp of the pantry's name keys. */
const isBookkeepingKey = (key: string | null) => key !== null && (key.startsWith('sync.') || key === 'pantry.keyVersion')

/** Tables announced under other names. Everything else is announced under its own. */
const ANNOUNCED_AS: Readonly<Record<string, readonly string[]>> = {
  // The cached copy of a subscribed calendar: its status alone, or the subscription with its events.
  ics_feed_cache: [ICS_STATUS_TABLE, 'ics_subscriptions'],
}

/** The tables whose rows changed and whose readers must hear of it. */
export function changedTables(writes: readonly Write[]): string[] {
  const tables = writes.filter((w) => !BOOKKEEPING.has(w.table) && !(w.table === 'kv' && isBookkeepingKey(w.key))).map((w) => w.table)
  return [...new Set(tables)].sort()
}

/** The changed tables that `emitted` does not announce. */
export function unannounced(changed: readonly string[], emitted: readonly string[]): string[] {
  if (emitted.includes(ALL_TABLES)) return []
  return changed.filter((t) => !(ANNOUNCED_AS[t] ?? [t]).some((name) => emitted.includes(name)))
}

/** What was announced although no row of it changed. */
export const announcedUnchanged = (changed: readonly string[], emitted: readonly string[]): string[] => emitted.filter((t) => !changed.includes(t))

/** Listens on the app's change bus. */
export function recordBus(): { take(): Promise<string[]>; stop(): void } {
  const seen = new Set<string>()
  const stop = subscribe((table) => seen.add(table))
  return {
    /** The tables delivered since the last take(), after the flush that is due (a zero-delay timer set before this one). */
    async take() {
      await new Promise((resolve) => setTimeout(resolve, 0))
      const out = [...seen].sort()
      seen.clear()
      return out
    },
    stop,
  }
}
