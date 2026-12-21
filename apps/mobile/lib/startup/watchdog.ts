/**
 * Startup watchdog: if the app has not reached its first screen within
 * STARTUP_TIMEOUT_MS of the bundle starting, it gives up waiting, hides the
 * splash screen and shows the startup error screen (the last startup step and
 * a "Copy details" button), instead of leaving the splash up forever.
 *
 * Pure JS with no native import, so it is started first thing in index.ts and
 * still fires when a native module failed to load. "First screen" means the
 * database and household have loaded (or failed to, which shows the Retry
 * screen): RootLayoutInner calls reachedFirstScreen() then.
 */
import { lastMark, mark } from './trace'

export const STARTUP_TIMEOUT_MS = 20_000

export type WatchdogState = 'waiting' | 'ready' | 'timed-out'

interface Timers {
  setTimeout: (fn: () => void, ms: number) => unknown
  clearTimeout: (handle: unknown) => void
}

export interface StartupWatchdog {
  /** Arms the timer (once; later calls do nothing). */
  start(): void
  /** The first screen is up: disarm, and clear a timeout that already fired. */
  reachedFirstScreen(): void
  state(): WatchdogState
  /** The step startup was on when the watchdog fired (or the latest step). */
  stuckAt(): string
  subscribe(listener: () => void): () => void
}

export function createStartupWatchdog(opts: {
  timeoutMs?: number
  timers?: Timers
  /** Called once when the timer fires before the first screen (hide the splash). */
  onTimeout?: () => void
} = {}): StartupWatchdog {
  const timeoutMs = opts.timeoutMs ?? STARTUP_TIMEOUT_MS
  const timers: Timers = opts.timers ?? {
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  }
  let current: WatchdogState = 'waiting'
  let handle: unknown = null
  let started = false
  let stuck = ''
  const listeners = new Set<() => void>()

  const set = (next: WatchdogState) => {
    if (next === current) return
    current = next
    for (const l of [...listeners]) l()
  }

  return {
    start() {
      if (started) return
      started = true
      handle = timers.setTimeout(() => {
        handle = null
        if (current !== 'waiting') return
        stuck = lastMark()
        mark('watchdog:timeout', `stuck at ${stuck}`)
        try {
          opts.onTimeout?.()
        } catch {
          // Hiding the splash is best effort; the error screen still renders.
        }
        set('timed-out')
      }, timeoutMs)
    },
    reachedFirstScreen() {
      if (current === 'ready') return
      if (handle !== null) {
        timers.clearTimeout(handle)
        handle = null
      }
      mark('first-screen')
      set('ready')
    },
    state: () => current,
    stuckAt: () => stuck || lastMark(),
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/** Best-effort splash hide that never throws, even when expo-splash-screen did not load. */
export function hideSplashSafely(): void {
  try {
    const SplashScreen = require('expo-splash-screen') as typeof import('expo-splash-screen')
    SplashScreen.hideAsync().catch(() => {})
  } catch {
    // Native module missing: nothing to hide through it.
  }
}

/** The app's watchdog, started by index.ts. */
export const startupWatchdog = createStartupWatchdog({ onTimeout: hideSplashSafely })
