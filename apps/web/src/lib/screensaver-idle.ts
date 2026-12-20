/**
 * Screensaver idle detection, kept free of React and of any global so it can be
 * unit tested with an injected clock.
 *
 * WHY IT IS NOT "ONE LONG setTimeout".
 * The previous implementation armed a single `setTimeout(timeoutMs)` and reset
 * it from event handlers. Browsers are free to throttle or suspend timers in
 * backgrounded, locked or low-power pages (iPad Safari does all three), and a
 * timer that is suspended is not guaranteed to fire at the right moment, or to
 * fire promptly on resume. Here idleness is a pure function of
 *
 *     now() - lastActivityAt >= timeoutMs
 *
 * evaluated by a coarse interval AND on demand whenever the page becomes
 * visible again. A throttled or suspended interval can therefore only delay the
 * check; it can never make the screensaver miss its start.
 */

/** Used when the stored value is missing or malformed. Matches the form default. */
export const DEFAULT_IDLE_TIMEOUT_MS = 300_000 // 5 min

/**
 * Smallest timeout honoured. A corrupt stored value such as `1` must not turn
 * the dashboard into a screensaver that starts a millisecond after every touch.
 */
export const MIN_IDLE_TIMEOUT_MS = 1_000

/** How often idleness is re-evaluated while the page is running normally. */
export const IDLE_CHECK_INTERVAL_MS = 1_000

// ---------------------------------------------------------------------------
// Unit conversion. The household stores milliseconds; people think in minutes.
// ---------------------------------------------------------------------------

export function minutesToMs(minutes: number): number {
  return Math.round(minutes * 60_000)
}

export function msToMinutes(ms: number): number {
  return ms / 60_000
}

/**
 * Turn the stored `screensaver_idle_timeout` into an effective timeout.
 *
 *  - `null`  -> the screensaver is disabled ("Never"): 0 or any negative number.
 *  - number  -> that many milliseconds, floored at MIN_IDLE_TIMEOUT_MS.
 *  - anything else (undefined, null, NaN, Infinity, strings) is malformed and
 *    falls back to the default rather than silently disabling the feature.
 */
export function resolveIdleTimeoutMs(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_IDLE_TIMEOUT_MS
  }
  if (raw <= 0) return null
  return Math.max(MIN_IDLE_TIMEOUT_MS, Math.round(raw))
}

/** Options offered in the settings form, in milliseconds. 0 means "Never". */
export const IDLE_TIMEOUT_OPTIONS: ReadonlyArray<{
  value: number
  label: string
  longLabel: string
}> = [
  { value: minutesToMs(1), label: '1 min', longLabel: '1 minute' },
  { value: minutesToMs(2), label: '2 min', longLabel: '2 minutes' },
  { value: minutesToMs(5), label: '5 min', longLabel: '5 minutes' },
  { value: minutesToMs(10), label: '10 min', longLabel: '10 minutes' },
  { value: minutesToMs(15), label: '15 min', longLabel: '15 minutes' },
  { value: minutesToMs(30), label: '30 min', longLabel: '30 minutes' },
  { value: 0, label: 'Never', longLabel: 'Never' },
]

// ---------------------------------------------------------------------------
// The timer
// ---------------------------------------------------------------------------

export interface IdleScheduler {
  setInterval: (fn: () => void, ms: number) => unknown
  clearInterval: (handle: unknown) => void
}

export interface IdleTimerOptions {
  /** `null` disables idle detection entirely. */
  timeoutMs: number | null
  /** Injectable wall clock. Defaults to Date.now, which keeps counting while a tab is suspended. */
  now?: () => number
  onIdle: () => void
  onActive?: () => void
  checkIntervalMs?: number
  scheduler?: IdleScheduler
}

export interface IdleTimer {
  /** Begin counting from now and start the coarse check interval. */
  start(): void
  /** Stop the interval. Does not fire onActive. */
  stop(): void
  /** Record user activity. Fires onActive if the timer was idle. */
  activity(): void
  /** Evaluate idleness against the clock right now (also called by the interval). */
  check(): void
  /**
   * Change the timeout in place. Last-activity time is kept, so a re-render or
   * a settings change never restarts the countdown from zero.
   */
  setTimeoutMs(timeoutMs: number | null): void
  isIdle(): boolean
  getTimeoutMs(): number | null
  /** Milliseconds until idle, 0 once idle, `null` when disabled. */
  msUntilIdle(): number | null
  /** Whole seconds, rounded up so it never shows 0 before the screensaver starts. */
  secondsUntilIdle(): number | null
}

const defaultScheduler: IdleScheduler = {
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
}

export function createIdleTimer(options: IdleTimerOptions): IdleTimer {
  const now = options.now ?? Date.now
  const checkIntervalMs = options.checkIntervalMs ?? IDLE_CHECK_INTERVAL_MS
  const scheduler = options.scheduler ?? defaultScheduler

  let timeoutMs: number | null = normalise(options.timeoutMs)
  let lastActivityAt = now()
  let idle = false
  let handle: unknown = null

  function normalise(value: number | null): number | null {
    if (value === null) return null
    if (!Number.isFinite(value) || value <= 0) return null
    return value
  }

  function becomeActive() {
    if (!idle) return
    idle = false
    options.onActive?.()
  }

  function check() {
    const t = now()
    // The wall clock moved backwards (manual change, NTP step). Treat it as
    // activity rather than waiting out a negative elapsed time.
    if (t < lastActivityAt) lastActivityAt = t

    if (timeoutMs === null) {
      becomeActive() // disabled while the screensaver was up: take it down
      return
    }
    if (!idle && t - lastActivityAt >= timeoutMs) {
      idle = true
      options.onIdle()
    }
  }

  function msUntilIdle(): number | null {
    if (timeoutMs === null) return null
    if (idle) return 0
    return Math.max(0, timeoutMs - (now() - lastActivityAt))
  }

  return {
    start() {
      lastActivityAt = now()
      if (handle !== null) scheduler.clearInterval(handle)
      handle = scheduler.setInterval(check, checkIntervalMs)
    },
    stop() {
      if (handle !== null) scheduler.clearInterval(handle)
      handle = null
    },
    activity() {
      lastActivityAt = now()
      becomeActive()
    },
    check,
    setTimeoutMs(next) {
      timeoutMs = normalise(next)
      check()
    },
    isIdle: () => idle,
    getTimeoutMs: () => timeoutMs,
    msUntilIdle,
    secondsUntilIdle() {
      const ms = msUntilIdle()
      return ms === null ? null : Math.ceil(ms / 1000)
    },
  }
}

// ---------------------------------------------------------------------------
// DOM binding
// ---------------------------------------------------------------------------

/**
 * Events that count as activity. Pointer and touch events cover iPad Safari,
 * which does not deliver real `mousemove`; `wheel` covers trackpads; `scroll`
 * is registered in the capture phase so scrolling inside any element counts
 * (scroll events do not bubble, so a plain document listener never saw them).
 */
export const IDLE_ACTIVITY_EVENTS = [
  'pointerdown',
  'pointermove',
  'touchstart',
  'touchmove',
  'touchend',
  'mousedown',
  'mousemove',
  'keydown',
  'wheel',
  'scroll',
] as const

type ActivityEvent = Event & { screenX?: number; screenY?: number }

interface ListenerTarget {
  addEventListener(
    type: string,
    listener: (event: ActivityEvent) => void,
    options?: AddEventListenerOptions | boolean
  ): void
  removeEventListener(
    type: string,
    listener: (event: ActivityEvent) => void,
    options?: EventListenerOptions | boolean
  ): void
}

export interface IdleBindingTargets {
  /** Usually `window`. */
  target: ListenerTarget
  /** Usually `document`. */
  document: ListenerTarget & { visibilityState?: string }
}

/**
 * Wire DOM activity into a timer. Returns an unbind function.
 *
 * Mouse and pointer moves that report the same coordinates as the previous one
 * are ignored: browsers synthesise those when content moves under a stationary
 * cursor (for example when the screensaver overlay itself mounts), and treating
 * them as activity would dismiss the screensaver the moment it appeared.
 */
export function bindIdleActivity(timer: IdleTimer, targets: IdleBindingTargets): () => void {
  const { target, document: doc } = targets
  let lastX: number | null = null
  let lastY: number | null = null

  const onActivity = (event: ActivityEvent) => {
    if (event.type === 'mousemove' || event.type === 'pointermove') {
      const x = event.screenX
      const y = event.screenY
      if (typeof x === 'number' && typeof y === 'number') {
        const same = x === lastX && y === lastY
        lastX = x
        lastY = y
        if (same) return
      }
    }
    timer.activity()
  }

  const onResume = () => timer.check()
  const onVisibility = () => {
    if (doc.visibilityState !== 'hidden') timer.check()
  }

  const listenerOptions = { capture: true, passive: true }
  for (const type of IDLE_ACTIVITY_EVENTS) {
    target.addEventListener(type, onActivity, listenerOptions)
  }
  doc.addEventListener('visibilitychange', onVisibility)
  target.addEventListener('pageshow', onResume)
  target.addEventListener('focus', onResume)

  return () => {
    for (const type of IDLE_ACTIVITY_EVENTS) {
      target.removeEventListener(type, onActivity, listenerOptions)
    }
    doc.removeEventListener('visibilitychange', onVisibility)
    target.removeEventListener('pageshow', onResume)
    target.removeEventListener('focus', onResume)
  }
}

// ---------------------------------------------------------------------------
// Debug indicator
// ---------------------------------------------------------------------------

/** Debug overlay is shown in development, or anywhere with ?debugScreensaver=1. */
export function isScreensaverDebugEnabled(search: string, nodeEnv: string | undefined): boolean {
  if (nodeEnv === 'development') return true
  try {
    return new URLSearchParams(search).get('debugScreensaver') === '1'
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Tap shield
// ---------------------------------------------------------------------------

/**
 * How long a transparent shield covers the page after the screensaver goes
 * away. The overlay is removed on the first `pointerdown`, but iOS then still
 * fires `touchstart`, `mouseup` and `click` for the same tap, and they land on
 * whatever is underneath (a delete button, a nav link). The same happens when
 * the page wakes up and the screensaver appears mid-tap.
 */
export const TAP_SHIELD_MS = 400

export function isTapShieldActive(shieldUntil: number, now: number): boolean {
  return shieldUntil > 0 && now < shieldUntil
}
