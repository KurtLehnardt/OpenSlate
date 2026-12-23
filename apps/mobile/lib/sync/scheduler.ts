/**
 * When a sync cycle runs (docs/specs/household-sync.md 8.8), and the gate that
 * makes "sync off" mean "no call" (G1).
 *
 * Nothing runs unless kv sync.enabled is '1' on this device: every trigger
 * (app start, return to the foreground, a local write, the timer) reads it
 * first, so with sync off the engine, and therefore the transport, is never
 * called. While the upload marker exists, a run resumes the upload instead of
 * a cycle (the engine's run()). A run never starts while a backup, restore,
 * erase, join or photo import holds its lock.
 *
 * lib/sync/runtime.ts creates it and binds it to the app state, the db bus and
 * the screensaver; components/sync/syncRuntime.ts gives it the platform's pieces.
 * Every error result backs off the same way, so `responseLost` (an answer that
 * never came) is retried exactly as `networkUnavailable` (no network), 8.8.
 */
import { currentBackupJob } from '../backup/busy'
import type { Driver } from '../db/driver'
import { isImportLockHeld } from '../photo-import-lock'
import type { CycleResult } from './engine'
import { isSyncEnabled, readStatus } from './state'

/** The app's locks a run waits for: a backup, restore, erase or join (lib/backup/busy.ts), or a photo import. */
export const appLocksHeld = (): boolean => currentBackupJob() !== null || isImportLockHeld()

/** About 3 seconds after a local write (debounced). */
export const LOCAL_WRITE_DELAY_MS = 3_000
/** Every 60 seconds in the foreground. */
export const FOREGROUND_INTERVAL_MS = 60_000
/** Every 5 minutes while the screensaver or sleep mode is on. */
export const DIMMED_INTERVAL_MS = 5 * 60_000
/** Retries back off exponentially up to this. */
export const MAX_BACKOFF_MS = 15 * 60_000

export interface SchedulerDeps {
  db: Driver
  /** The engine's run(): the upload while its marker exists, otherwise a cycle. */
  run: () => Promise<CycleResult>
  /** True while a backup, restore, erase, join or photo import holds its lock. */
  isBlocked: () => boolean
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  /** The clock (epoch ms) the backoff and sync.status.retryAt are read against; the engine's clock. */
  now?: () => number
  /** Reports an unexpected failure of a run (a bug); the scheduler keeps going. */
  onError?: (err: unknown) => void
}

export interface SyncScheduler {
  /** App start. */
  start(): void
  /** The app returned to the foreground. */
  foreground(): void
  /** The app went to the background: no timer runs. */
  background(): void
  /** A local write (the db bus): a run about 3 seconds later. */
  localWrite(): void
  /** The screensaver or sleep mode: the timer slows down. */
  setDimmed(dimmed: boolean): void
  /** Stop every timer for good. */
  stop(): void
  /** Run now (Sync now); resolves with what the run did, or null when nothing ran. */
  runNow(): Promise<CycleResult | null>
}

export function createSyncScheduler(deps: SchedulerDeps): SyncScheduler {
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  let timer: unknown = null
  let foreground = false
  let dimmed = false
  let stopped = false
  let running: Promise<CycleResult | null> | null = null
  let again = false
  let failures = 0
  const nowMs = deps.now ?? (() => Date.now())
  // After an error, no automatic run (the foreground, a local write) before the backoff
  // ends; Sync now still runs. CloudKit's retryAfterSeconds is kept by the engine in
  // sync.status.retryAt, which every run honours, whatever started it (8.8).
  let holdUntil = 0
  // A run was skipped for sync.status.retryAt: the next timer is set for then.
  let deferredUntil = 0
  // A local write came in while a run was going on: the next timer is the short one.
  let localDuringRun = false

  const schedule = (ms: number) => {
    if (stopped) return
    if (timer !== null) clearTimer(timer)
    timer = setTimer(() => {
      timer = null
      void runNow()
    }, ms)
  }

  const interval = () => (dimmed ? DIMMED_INTERVAL_MS : FOREGROUND_INTERVAL_MS)

  /** A timer for an automatic run: never before the backoff ends. */
  const scheduleAuto = (ms: number) => schedule(Math.max(ms, holdUntil - nowMs()))

  const nextDelay = (result: CycleResult | null): number => {
    if (result && result.kind === 'error') {
      failures++
      const backoff = Math.min(MAX_BACKOFF_MS, 5_000 * 2 ** Math.min(failures - 1, 10))
      return Math.max(backoff, (result.retryAfterSeconds ?? 0) * 1000)
    }
    failures = 0
    return interval()
  }

  async function runOnce(): Promise<CycleResult | null> {
    // G1: sync off means no call. Read on every run, never cached.
    if (!(await isSyncEnabled(deps.db))) return null
    if (deps.isBlocked()) return null
    // CloudKit asked to wait (requestRateLimited, zoneBusy, serviceUnavailable): no call before then.
    const retryAt = Date.parse((await readStatus(deps.db)).retryAt ?? '')
    if (retryAt > nowMs()) {
      deferredUntil = retryAt
      return null
    }
    return deps.run()
  }

  function runNow(): Promise<CycleResult | null> {
    if (stopped) return Promise.resolve(null)
    if (running) {
      again = true
      return running
    }
    running = (async () => {
      let result: CycleResult | null = null
      deferredUntil = 0
      localDuringRun = false
      try {
        do {
          again = false
          result = await runOnce()
        } while (again && !stopped)
      } catch (err) {
        deps.onError?.(err)
        result = { kind: 'error', code: 'internal' }
      } finally {
        running = null
      }
      if (foreground && !stopped && result !== null && result.kind !== 'off' && result.kind !== 'turned_off') {
        const delay = nextDelay(result)
        holdUntil = result.kind === 'error' ? nowMs() + delay : 0
        // A local write made during the run is pushed soon, unless the run failed and backs off.
        schedule(localDuringRun && result.kind !== 'error' ? Math.min(delay, LOCAL_WRITE_DELAY_MS) : delay)
      } else if (foreground && !stopped && result === null) {
        schedule(deferredUntil > 0 ? Math.max(0, deferredUntil - nowMs()) : interval())
      }
      return result
    })()
    return running
  }

  return {
    start() {
      foreground = true
      void runNow()
    },
    foreground() {
      foreground = true
      // Backing off after an error: the timer already waits for its end.
      if (holdUntil > nowMs()) scheduleAuto(0)
      else void runNow()
    },
    background() {
      foreground = false
      if (timer !== null) clearTimer(timer)
      timer = null
    },
    localWrite() {
      if (running) localDuringRun = true
      if (foreground) scheduleAuto(LOCAL_WRITE_DELAY_MS)
    },
    setDimmed(next: boolean) {
      dimmed = next
    },
    stop() {
      stopped = true
      if (timer !== null) clearTimer(timer)
      timer = null
    },
    runNow,
  }
}
