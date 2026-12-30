/**
 * When device events are read again (R7). expo-calendar has no change
 * notification, so the screen refreshes when the app returns to the
 * foreground, when the visible range or the settings change (the query key),
 * after OpenSlate writes, and on a five minute poll while the Calendar screen
 * is visible. No react-native import, so it is unit-testable under plain node.
 */
export const EXTERNAL_EVENTS_KEY = 'external-events'

export const POLL_INTERVAL_MS = 5 * 60 * 1000

/**
 * How old an answer may be and still say that a day is free: three polls, so that one failed read, or a short look at
 * another tab, says nothing yet.
 */
export const MAX_ANSWER_AGE_MS = 3 * POLL_INTERVAL_MS

/** How long a month's calendar query stays cached with no screen on it (the default 5 min would drop it on a wall display left on one month). */
export const PREFETCH_GC_TIME_MS = 45 * 60_000

/** The query key of the events of `range`. The range is part of it, so a new range reads again. */
export function externalEventsKey(range: { start: Date; end: Date }): [string, number, number] {
  return [EXTERNAL_EVENTS_KEY, range.start.getTime(), range.end.getTime()]
}

/** One provider's query for `range`. It sits under `externalEventsKey(range)`, so refetching that refetches every provider. */
export function providerEventsKey(range: { start: Date; end: Date }, kind: string): [string, number, number, string] {
  return [EXTERNAL_EVENTS_KEY, range.start.getTime(), range.end.getTime(), kind]
}

/** True when an AppState change brings the app back to the foreground. */
export function isForegroundTransition(previous: string, next: string): boolean {
  return previous !== 'active' && next === 'active'
}

export interface Timers {
  setInterval: (fn: () => void, ms: number) => unknown
  clearInterval: (id: unknown) => void
}

/** How much later than a poll createDuePoller reads: a screen that polls the same range has read it by then. */
export const DUE_GRACE_MS = 10_000

/**
 * A poll for a range that another screen may be polling too: `read` runs only when the last read (`readAt`, epoch ms)
 * is older than a poll, whoever made it. One timer.
 */
export function createDuePoller(
  { read, readAt }: { read: () => void; readAt: () => number },
  { now, setTimer, clearTimer } = { now: () => Date.now(), setTimer: (fn: () => void, ms: number): unknown => setTimeout(fn, ms), clearTimer: (id: unknown) => clearTimeout(id as never) }
): { start(): void; stop(): void } {
  let id: unknown = null
  const wait = (ms: number) => {
    id = setTimer(() => {
      const left = readAt() + POLL_INTERVAL_MS + DUE_GRACE_MS - now()
      if (left <= 0) read()
      // After a read, and after a clock that was set back, no longer than a whole poll.
      wait(left <= 0 ? POLL_INTERVAL_MS + DUE_GRACE_MS : Math.min(left, POLL_INTERVAL_MS + DUE_GRACE_MS))
    }, ms)
  }
  return {
    start() {
      if (id === null) wait(POLL_INTERVAL_MS + DUE_GRACE_MS)
    },
    stop() {
      if (id !== null) clearTimer(id)
      id = null
    },
  }
}

/** A repeating tick that can be started and stopped; starting twice does not double it. */
export function createPoller(
  tick: () => void,
  timers: Timers = { setInterval: (fn, ms) => setInterval(fn, ms), clearInterval: (id) => clearInterval(id as never) },
  intervalMs: number = POLL_INTERVAL_MS
): { start(): void; stop(): void; readonly running: boolean } {
  let id: unknown = null
  return {
    start() {
      if (id !== null) return
      id = timers.setInterval(tick, intervalMs)
    },
    stop() {
      if (id === null) return
      timers.clearInterval(id)
      id = null
    },
    get running() {
      return id !== null
    },
  }
}
