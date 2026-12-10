/**
 * The screensaver idle state machine. Pure: no React, no AppState, no timers,
 * no clock of its own. Every event carries its own timestamp, so tests drive
 * time by hand and a throttled or suspended timer can only delay a check.
 *
 * Idleness is a function of the clock, never of a timer firing:
 *
 *     idle = now - lastActivityAt >= timeoutMs
 *
 * evaluated on 'tick' events (a coarse interval) and on 'foreground'.
 *
 * NO "DISMISSED" FLAG. The web version (PR #137) kept a separate flag that
 * said "the user dismissed it" and cleared it only on an idle -> active
 * transition. After a Preview (never idle) the flag stayed set and swallowed
 * the next real idle period. Here dismissing does exactly what a touch does:
 * it moves lastActivityAt to now and clears 'idle'. There is nothing left over
 * that could outlive the dismissal, so the next idle always comes.
 */

export interface IdleState {
  /** When the user last did anything (ms, the clock the events use). */
  lastActivityAt: number
  /** The app is in the background: no idle period runs, nothing shows. */
  inBackground: boolean
  /** No touch for `timeoutMs`. Independent of the allowed hours. */
  idle: boolean
  /** Shown on purpose (the settings Preview), not because of idleness. */
  previewing: boolean
  /** The overlay should be on screen: previewing, or idle inside the allowed hours. */
  shown: boolean
  /** The on-screen keyboard is up: someone is typing, so nothing goes idle. */
  keyboardUp: boolean
  /**
   * Hold the screen on: the screensaver is enabled, the app is in the
   * foreground and nothing is presented. iOS Auto-Lock (2 minutes by default)
   * would otherwise lock the screen before a 5 minute idle timeout could ever
   * show the overlay. The allowed hours do NOT matter here (a wall iPad is
   * normally plugged in); they decide only whether the overlay shows.
   */
  keepAwake: boolean
  /**
   * Something is presented over the app (a sheet, any Modal, a modal route),
   * so the overlay could not be presented anyway: iOS shows one modal at a
   * time. While blocked nothing goes idle and nothing is kept awake, so the
   * normal Auto-Lock applies. The idle countdown restarts when it unblocks.
   */
  blocked: boolean
}

export type IdleEvent =
  | { type: 'touch'; at: number }
  | { type: 'foreground'; at: number }
  | { type: 'background'; at: number }
  | { type: 'tick'; at: number }
  | { type: 'dismiss'; at: number }
  | { type: 'preview'; at: number }
  | { type: 'keyboardShow'; at: number }
  | { type: 'keyboardHide'; at: number }

export interface IdleConfig {
  /** null: the screensaver is off, nothing goes idle. */
  timeoutMs: number | null
  /** Whether the current hour allows the OVERLAY (lib/screensaver/hours.ts). It does not affect keepAwake. */
  allowed: boolean
  /** Something is presented (lib/screensaver/presented.ts): no idle, no keep-awake. */
  blocked: boolean
}

export function initialIdleState(at: number): IdleState {
  return {
    lastActivityAt: at,
    inBackground: false,
    idle: false,
    previewing: false,
    shown: false,
    keyboardUp: false,
    keepAwake: false,
    blocked: false,
  }
}

/** The state after the user did something at `at`: a fresh idle countdown, nothing shown. */
function active(at: number, inBackground: boolean, keyboardUp: boolean, blocked: boolean): IdleState {
  return {
    lastActivityAt: at,
    inBackground,
    idle: false,
    previewing: false,
    shown: false,
    keyboardUp,
    keepAwake: false,
    blocked,
  }
}

/**
 * Derive idle and shown from the clock. `lastActivityAt` in the future (the
 * wall clock was set back) counts as activity now rather than waiting out a
 * negative elapsed time.
 */
function evaluate(state: IdleState, at: number, config: IdleConfig): IdleState {
  if (config.blocked) {
    // Something is presented: nothing runs. The countdown is held at "now", so it starts afresh the moment the
    // presentation goes away (a sheet that was open for an hour does not count as an hour of idleness).
    return { ...state, lastActivityAt: at, idle: false, previewing: false, shown: false, keepAwake: false, blocked: true }
  }
  // Just unblocked: restart the countdown from now.
  const lastActivityAt = state.blocked ? at : Math.min(state.lastActivityAt, at)
  const idle =
    !state.inBackground && !state.keyboardUp && config.timeoutMs !== null && at - lastActivityAt >= config.timeoutMs
  const shown = !state.inBackground && (state.previewing || (idle && config.allowed))
  const keepAwake = !state.inBackground && config.timeoutMs !== null
  if (
    lastActivityAt === state.lastActivityAt &&
    idle === state.idle &&
    shown === state.shown &&
    keepAwake === state.keepAwake &&
    !state.blocked
  ) {
    return state
  }
  return { ...state, lastActivityAt, idle, shown, keepAwake, blocked: false }
}

export function reduceIdle(state: IdleState, event: IdleEvent, config: IdleConfig): IdleState {
  switch (event.type) {
    case 'touch':
    case 'dismiss':
      // The same transition on purpose. A touch that lands while the app is in the background (possible during a
      // transition) must not clear that flag: only 'foreground' does.
      return evaluate(active(event.at, state.inBackground, state.keyboardUp, state.blocked), event.at, config)
    case 'foreground':
      // Coming back counts as activity: the iPad was woken by someone. The keyboard flag restarts from "down":
      // iOS hides the keyboard when the app goes away, and a flag that missed its hide event would block the
      // screensaver for good.
      return evaluate(active(event.at, false, false, state.blocked), event.at, config)
    case 'background':
      // Nothing runs, nothing shows. A Preview does not survive a trip to the background.
      return evaluate(active(event.at, true, false, state.blocked), event.at, config)
    case 'keyboardShow':
      // Typing is activity, and while the keyboard is up nothing goes idle (a long reply to a task or a recipe
      // can run past the timeout with no touch at all).
      return evaluate(active(event.at, state.inBackground, true, state.blocked), event.at, config)
    case 'keyboardHide':
      return evaluate(active(event.at, state.inBackground, false, state.blocked), event.at, config)
    case 'preview':
      // A preview needs the overlay to be presentable: not in the background, not under a sheet.
      if (state.inBackground || config.blocked) return state
      return evaluate({ ...state, previewing: true }, event.at, config)
    case 'tick':
      return evaluate(state, event.at, config)
  }
}

// ---------------------------------------------------------------------------
// The store: the machine plus a clock and a coarse interval, still free of React.
// ---------------------------------------------------------------------------

/** How often idleness is re-evaluated. A late or skipped tick only delays the overlay; foreground re-checks at once. */
export const IDLE_TICK_MS = 1_000

export interface IdleScheduler {
  setInterval: (fn: () => void, ms: number) => unknown
  clearInterval: (handle: unknown) => void
}

export interface IdleStoreOptions {
  now: () => number
  /** The current settings, read on every event (a settings change needs no restart). */
  getConfig: (at: number) => IdleConfig
  scheduler?: IdleScheduler
  tickMs?: number
}

/** What a view needs. A new object only when a value changes, so a touch does not re-render anything. */
export interface IdleSnapshot {
  shown: boolean
  previewing: boolean
  /** Keep the screen on (see IdleState.keepAwake). */
  keepAwake: boolean
}

export interface IdleStore {
  getSnapshot(): IdleSnapshot
  subscribe(listener: () => void): () => void
  dispatch(type: IdleEvent['type']): void
  /** Start the coarse interval. Calling it twice keeps one interval. */
  start(): void
  stop(): void
}

const defaultScheduler: IdleScheduler = {
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
}

export function createIdleStore(options: IdleStoreOptions): IdleStore {
  const scheduler = options.scheduler ?? defaultScheduler
  const tickMs = options.tickMs ?? IDLE_TICK_MS
  let state = initialIdleState(options.now())
  let snapshot: IdleSnapshot = { shown: false, previewing: false, keepAwake: false }
  let handle: unknown = null
  const listeners = new Set<() => void>()

  function dispatch(type: IdleEvent['type']) {
    const at = options.now()
    state = reduceIdle(state, { type, at }, options.getConfig(at))
    if (
      state.shown !== snapshot.shown ||
      state.previewing !== snapshot.previewing ||
      state.keepAwake !== snapshot.keepAwake
    ) {
      snapshot = { shown: state.shown, previewing: state.previewing, keepAwake: state.keepAwake }
      listeners.forEach((l) => l())
    }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dispatch,
    start() {
      if (handle !== null) return
      handle = scheduler.setInterval(() => dispatch('tick'), tickMs)
    },
    stop() {
      if (handle !== null) scheduler.clearInterval(handle)
      handle = null
    },
  }
}
