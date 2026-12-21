/**
 * Startup watchdog: if startup makes no progress for STARTUP_TIMEOUT_MS before
 * the first screen, it hides the splash screen and shows the startup error
 * screen (the last startup step and a "Copy details" button), instead of
 * leaving the splash up forever.
 *
 * It measures a stall, not the total time:
 * - every startup milestone (lib/startup/trace.ts mark()) re-arms the timer;
 * - the timer is paused while the app is in the background, so switching away
 *   during startup does not count;
 * - when the stalled step is long, legitimate work (a database migration, the
 *   pantry re-key, the change-log compaction) it shows "Updating your data…"
 *   instead, because closing the app then would roll the step back and the
 *   next launch would start it again.
 *
 * Pure JS with no Expo import, so it is started first thing in index.ts and
 * still fires when a native module failed to load. "First screen" means the
 * database and household have loaded (or failed to, which shows the Retry
 * screen): RootLayoutInner calls reachedFirstScreen() then.
 */
import { lastMark, mark, onMark, setTraceWriter } from './trace'

export const STARTUP_TIMEOUT_MS = 20_000

/** Steps that can legitimately take a long time on a large database or an old iPad. */
const LONG_WORK = /^db:(migrate|pantry-keys|compact)/
/** Marks that are not progress: the watchdog's own, and errors. */
const NOT_PROGRESS = /^(watchdog:|js-error|unhandled-rejection)|:error$/

/** 'updating': long data work is in progress (not a failure); 'timed-out': startup stalled. */
export type WatchdogState = 'waiting' | 'updating' | 'ready' | 'timed-out'

interface Timers {
  setTimeout: (fn: () => void, ms: number) => unknown
  clearTimeout: (handle: unknown) => void
}

/** The part of React Native's AppState the watchdog uses. */
export interface AppStateLike {
  currentState: string | null | undefined
  addEventListener(type: 'change', listener: (state: string) => void): { remove(): void }
}

export interface StartupWatchdog {
  /** Arms the timer (once; later calls do nothing). */
  start(): void
  /** Startup failed before the first screen (the guard shows the error screen): disarm for good; the state no longer changes. */
  stop(): void
  /** The first screen is up: disarm, and clear a screen that is already showing. */
  reachedFirstScreen(): void
  state(): WatchdogState
  /** The step startup was on when the watchdog fired (or the latest step). */
  stuckAt(): string
  subscribe(listener: () => void): () => void
}

export function createStartupWatchdog(opts: {
  timeoutMs?: number
  timers?: Timers
  /** Called when the watchdog first shows a screen over the app (hide the splash so it is visible). */
  onTimeout?: () => void
  /** Called once when the first screen is reached. */
  onFirstScreen?: () => void
  /** React Native's AppState, looked up when start() runs; null (tests, no React Native) never pauses. */
  appState?: () => AppStateLike | null
} = {}): StartupWatchdog {
  const timeoutMs = opts.timeoutMs ?? STARTUP_TIMEOUT_MS
  const timers: Timers = opts.timers ?? {
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  }
  let current: WatchdogState = 'waiting'
  let handle: unknown = null
  let started = false
  let inBackground = false
  let splashHidden = false
  let stuck = ''
  /** The latest real startup step: unlike lastMark(), never the watchdog's own marks or errors. */
  let lastProgress = ''
  let stopped = false
  let stopListening: (() => void)[] = []
  const listeners = new Set<() => void>()

  const set = (next: WatchdogState) => {
    if (next === current) return
    current = next
    for (const l of [...listeners]) l()
  }

  const disarm = () => {
    if (handle === null) return
    timers.clearTimeout(handle)
    handle = null
  }

  const hideSplash = () => {
    if (splashHidden) return
    splashHidden = true
    try {
      opts.onTimeout?.()
    } catch {
      // Hiding the splash is best effort; the screen still renders.
    }
  }

  const fire = () => {
    handle = null
    if (current !== 'waiting' && current !== 'updating') return
    stuck = lastProgress || lastMark()
    if (LONG_WORK.test(stuck)) {
      if (current !== 'updating') mark('watchdog:updating', stuck)
      hideSplash()
      set('updating')
      // No timer while updating: the next step re-arms it.
      return
    }
    mark('watchdog:timeout', `stuck at ${stuck}`)
    hideSplash()
    set('timed-out')
  }

  /** (Re)starts the full timeout, unless startup is done, failed for now, or the app is in the background. */
  const arm = () => {
    disarm()
    if (stopped || inBackground || (current !== 'waiting' && current !== 'updating')) return
    handle = timers.setTimeout(fire, timeoutMs)
  }

  const onProgress = (step: string) => {
    if (stopped || current === 'ready' || NOT_PROGRESS.test(step)) return
    lastProgress = step
    // Startup moved on: whatever was showing no longer applies (stay on "Updating" while the data work continues).
    if (!(current === 'updating' && LONG_WORK.test(step))) set('waiting')
    arm()
  }

  const onAppState = (next: string) => {
    if (next === 'background') {
      inBackground = true
      disarm()
    } else if (next === 'active' && inBackground) {
      inBackground = false
      arm()
    }
  }

  return {
    start() {
      if (started) return
      started = true
      const latest = lastMark()
      if (!NOT_PROGRESS.test(latest)) lastProgress = latest
      stopListening.push(onMark(onProgress))
      try {
        const appState = opts.appState?.() ?? null
        if (appState) {
          inBackground = appState.currentState === 'background'
          const sub = appState.addEventListener('change', onAppState)
          stopListening.push(() => sub.remove())
        }
      } catch {
        // No AppState: the timer simply never pauses.
      }
      arm()
    },
    stop() {
      stopped = true
      disarm()
      for (const stop of stopListening) stop()
      stopListening = []
    },
    reachedFirstScreen() {
      if (current === 'ready') return
      disarm()
      for (const stop of stopListening) stop()
      stopListening = []
      mark('first-screen')
      set('ready')
      try {
        opts.onFirstScreen?.()
      } catch {
        // Best effort.
      }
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

/** React Native's AppState; react-native is loaded by then (index.ts imports it). */
function appState(): AppStateLike | null {
  try {
    return (require('react-native') as typeof import('react-native')).AppState
  } catch {
    return null
  }
}

/**
 * The app's watchdog, started by index.ts. Once the first screen is up the trace file is left as it is: later marks
 * (errors during normal use) stay in memory and never reach Documents/startup-trace.log, which device backups include.
 */
export const startupWatchdog = createStartupWatchdog({
  onTimeout: hideSplashSafely,
  onFirstScreen: () => setTraceWriter(null),
  appState,
})
