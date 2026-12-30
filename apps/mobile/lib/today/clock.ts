/**
 * The one clock of the Today screen (docs/specs/today-screen.md 10). It keeps a single timer, for the next full minute
 * or the next change of the list, whichever is first, and has two kinds of listeners: the few words that show the
 * minute, and the list, which is told only when an event starts or ends or the day is over. While it is stopped (another
 * tab, the screensaver, the background) there is no timer; started again it reads the time at once. Pure: no React.
 */
import { MAX_TIMER_MS } from '../board-clock'
import { msToNextMinute } from '../screensaver/clock'

const MINUTE_MS = 60_000

export interface TodayClock {
  /** The minute that is showing, as epoch ms. The same number until the next one. */
  minute(): number
  subscribeMinute(listener: () => void): () => void
  /** Goes up when the list must be put together again. */
  changes(): number
  subscribeChanges(listener: () => void): () => void
  /** When the clock alone changes the list next (Agenda.changesAt). */
  setChangesAt(at: number): void
  /** The list is put together again, also while the clock is stopped. No timer starts. */
  look(): void
  /** Start or stop. Starting always reads the time. */
  setRunning(running: boolean): void
}

export interface TodayClockDeps {
  now: () => number
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (handle: unknown) => void
}

const REAL: TodayClockDeps = {
  now: () => Date.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

export function createTodayClock({ now, setTimer, clearTimer }: TodayClockDeps = REAL): TodayClock {
  const minuteOf = (ms: number) => ms - (ms % MINUTE_MS)
  let last = now()
  let minute = minuteOf(last)
  let changes = 0
  let changesAt = Infinity
  let running = false
  let timer: unknown = null
  const minuteListeners = new Set<() => void>()
  const changeListeners = new Set<() => void>()

  const schedule = () => {
    if (timer !== null) clearTimer(timer)
    timer = null
    if (!running) return
    const ms = now()
    timer = setTimer(read, Math.min(Math.max(1, Math.min(msToNextMinute(ms), changesAt - ms)), MAX_TIMER_MS))
  }

  function read() {
    const ms = now()
    // The device's clock was set back: what was over may be to come again.
    const due = ms >= changesAt || ms < last
    last = ms
    const nextMinute = minuteOf(ms)
    const moved = nextMinute !== minute
    minute = nextMinute
    if (due) {
      // Until the list says when it changes next, there is nothing to wait for but the minute.
      changesAt = Infinity
      changes += 1
    }
    schedule()
    if (due) changeListeners.forEach((l) => l())
    if (moved) minuteListeners.forEach((l) => l())
  }

  const subscribeTo = (listeners: Set<() => void>) => (listener: () => void) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  }

  return {
    minute: () => minute,
    subscribeMinute: subscribeTo(minuteListeners),
    changes: () => changes,
    subscribeChanges: subscribeTo(changeListeners),
    setChangesAt(at) {
      if (at === changesAt) return
      changesAt = at
      schedule()
    },
    look() {
      changes += 1
      changeListeners.forEach((l) => l())
    },
    setRunning(on) {
      running = on
      if (on) read()
      else schedule()
    },
  }
}
