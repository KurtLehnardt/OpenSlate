/**
 * In-process change bus for the local database.
 *
 * Writers (repositories, restore, sync) call `emit(table)` after changing a
 * table, or `emitAll()` after changing everything (restore from backup,
 * household wipe). Readers -- `hooks/useLocalInvalidation.ts` -- `subscribe`
 * and invalidate the TanStack Query keys that read that table.
 *
 * Emits are coalesced: every emit made in the same tick (before the next
 * macrotask) is delivered once, in one flush, with each table at most once.
 * After `emitAll()` a flush delivers only ALL_TABLES ('*'), which subsumes
 * any specific tables emitted alongside it.
 *
 * Emitting from inside `repos.tx()` (before COMMIT) is fine: a refetch the
 * flush triggers queues behind the open transaction on the driver and so sees
 * the committed data. A rolled-back write merely causes a harmless refetch.
 *
 * Subscribers are called synchronously during the flush; one that throws is
 * reported and does not stop the others.
 */

/**
 * Not a table: emitted when only the update status of a calendar subscription changed (a 304, an error), so the
 * subscription list refreshes and the events shown from the calendars are not reloaded.
 */
export const ICS_STATUS_TABLE = 'ics_status'

/** Delivered to subscribers in place of a table name after `emitAll()`. */
export const ALL_TABLES = '*'

export type BusListener = (table: string) => void

export interface Bus {
  emit(table: string): void
  emitAll(): void
  /** Returns the unsubscribe function. */
  subscribe(fn: BusListener): () => void
}

export interface BusOptions {
  /** Schedules the flush. Defaults to setTimeout(fn, 0) (next macrotask). */
  schedule?: (flush: () => void) => void
  /** Where a throwing subscriber is reported. Defaults to console.error. */
  onError?: (err: unknown) => void
}

export function createBus(opts: BusOptions = {}): Bus {
  const schedule = opts.schedule ?? ((flush: () => void) => void setTimeout(flush, 0))
  const onError = opts.onError ?? ((err: unknown) => console.error('db bus subscriber failed', err))
  const listeners = new Set<BusListener>()
  let pending = new Set<string>()
  let all = false
  let scheduled = false

  function flush() {
    scheduled = false
    const tables = all ? [ALL_TABLES] : [...pending]
    pending = new Set()
    all = false
    // Snapshot: subscribing/unsubscribing during a flush affects the next one.
    for (const fn of [...listeners]) {
      for (const table of tables) {
        try {
          fn(table)
        } catch (err) {
          onError(err)
        }
      }
    }
  }

  function request() {
    if (scheduled) return
    scheduled = true
    schedule(flush)
  }

  return {
    emit(table) {
      if (!all) pending.add(table)
      request()
    },
    emitAll() {
      all = true
      pending.clear()
      request()
    },
    subscribe(fn) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
  }
}

const bus = createBus()

/** Announce that `table` changed. Coalesced per tick. */
export const emit = (table: string): void => bus.emit(table)
/** Announce that every table may have changed (restore, wipe). */
export const emitAll = (): void => bus.emitAll()
/** Listen for changes; returns the unsubscribe function. */
export const subscribe = (fn: BusListener): (() => void) => bus.subscribe(fn)
