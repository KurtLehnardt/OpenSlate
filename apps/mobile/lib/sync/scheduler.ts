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
 * never came) is retried exactly as `networkUnavailable` (no network), 8.8. The
 * backoff holds back only the timer and local writes: a return to the foreground
 * runs at once (8.8 lists it as a trigger), and only CloudKit's own wait
 * (sync.status.retryAt) holds back every run (#331).
 */
import { currentBackupJob } from '../backup/busy'
import type { Driver } from '../db/driver'
import { isImportLockHeld } from '../photo-import-lock'
import type { CycleResult } from './engine'
import { isSyncEnabled, MAX_RETRY_WAIT_MS, readStatus } from './state'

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
/**
 * A return to the foreground runs at once even while backing off (#331 item 1), but not within
 * this long after a failure: the app going back and forth during an outage starts no burst of
 * failing runs (#341 N2). The backoff timer is set again instead.
 */
export const FOREGROUND_MIN_GAP_MS = 5_000

/**
 * The engine caps sync.status.retryAt at MAX_RETRY_WAIT_MS ahead when it writes it; one further
 * ahead means the device clock was moved back afterwards, and it is ignored: every run (Sync now
 * included) would otherwise be skipped for as long as the clock moved, with no message (#331 item 2).
 */
export { MAX_RETRY_WAIT_MS }

/**
 * The time CloudKit asked the app to wait for (sync.status.retryAt, written by the
 * engine from retryAfterSeconds), when it is still ahead and no more than
 * MAX_RETRY_WAIT_MS ahead; null when nothing holds a run back.
 */
export async function cloudKitWaitUntil(db: Driver, nowMs: number): Promise<number | null> {
  const at = Date.parse((await readStatus(db)).retryAt ?? '')
  if (!(at > nowMs) || at - nowMs > MAX_RETRY_WAIT_MS) return null
  return at
}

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
  /**
   * The app returned from the background: a run at once, unless CloudKit asked to wait or the last
   * run failed less than FOREGROUND_MIN_GAP_MS ago (then the backoff timer is set again).
   */
  foreground(): void
  /** The app went to the background: no timer runs. */
  background(): void
  /** A local write (the db bus): a run about 3 seconds later. */
  localWrite(): void
  /** The screensaver or sleep mode: the timer slows down; when it goes away, a slow timer waiting is cut to the foreground interval. */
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
  // After an error, no local write starts a run before the backoff ends (#330 N1). A
  // return to the foreground and Sync now still run at once (#331 item 1). CloudKit's
  // retryAfterSeconds is kept by the engine in sync.status.retryAt, which every run
  // honours, whatever started it (8.8).
  let holdUntil = 0
  // When the last run that failed ended (epoch ms); 0 when the last run did not fail.
  let failedAt = 0
  // When the waiting timer, a plain interval (no error, no wait asked for), was set; null otherwise.
  let plainSince: number | null = null
  // A run was skipped for sync.status.retryAt: the next timer is set for then.
  let deferredUntil = 0
  // A local write came in while a run was going on: the next timer is the short one.
  let localDuringRun = false

  const schedule = (ms: number, plain = false) => {
    if (stopped) return
    if (timer !== null) clearTimer(timer)
    plainSince = plain ? nowMs() : null
    timer = setTimer(() => {
      timer = null
      plainSince = null
      void runNow()
    }, ms)
  }

  const interval = () => (dimmed ? DIMMED_INTERVAL_MS : FOREGROUND_INTERVAL_MS)

  /** A local write's (or an early foreground's) timer: never before the backoff ends (a hold further ahead than any wait is a clock moved back, and ignored). */
  const scheduleAfterWrite = (ms: number) => {
    const hold = holdUntil - nowMs()
    schedule(Math.max(ms, hold > MAX_RETRY_WAIT_MS ? 0 : hold))
  }

  const nextDelay = (result: CycleResult | null): number => {
    if (result && result.kind === 'error') {
      failures++
      const backoff = Math.min(MAX_BACKOFF_MS, 5_000 * 2 ** Math.min(failures - 1, 10))
      return Math.max(backoff, Math.min(MAX_RETRY_WAIT_MS, (result.retryAfterSeconds ?? 0) * 1000))
    }
    failures = 0
    return interval()
  }

  async function runOnce(): Promise<CycleResult | null> {
    // G1: sync off means no call. Read on every run, never cached.
    if (!(await isSyncEnabled(deps.db))) return null
    if (deps.isBlocked()) return null
    // CloudKit asked to wait (requestRateLimited, zoneBusy, serviceUnavailable): no call before then.
    const retryAt = await cloudKitWaitUntil(deps.db, nowMs())
    if (retryAt !== null) {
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
      try {
        do {
          again = false
          // A write made before this run, also during the one before it, goes with this run.
          localDuringRun = false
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
        failedAt = result.kind === 'error' ? nowMs() : 0
        // A local write made during the run is pushed soon, unless the run failed and backs off.
        if (result.kind === 'error') schedule(delay)
        else if (localDuringRun) schedule(Math.min(delay, LOCAL_WRITE_DELAY_MS))
        else schedule(delay, true)
      } else if (foreground && !stopped && result === null) {
        if (deferredUntil > 0) schedule(Math.max(0, deferredUntil - nowMs()))
        else schedule(interval(), true)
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
      // At once, also while backing off after an error (8.8): back on a network after a run of
      // failures, opening the app syncs now. CloudKit's own wait still holds the run (runOnce).
      // Not right after a failure, though: then the backoff timer is set again (#341 N2).
      const sinceFailure = nowMs() - failedAt
      if (failedAt > 0 && sinceFailure >= 0 && sinceFailure < FOREGROUND_MIN_GAP_MS) scheduleAfterWrite(0)
      else void runNow()
    },
    background() {
      foreground = false
      if (timer !== null) clearTimer(timer)
      timer = null
    },
    localWrite() {
      if (running) localDuringRun = true
      if (foreground) scheduleAfterWrite(LOCAL_WRITE_DELAY_MS)
    },
    setDimmed(next: boolean) {
      const woke = dimmed && !next
      dimmed = next
      // The screensaver or sleep mode went away while the slow timer waits: the next run comes
      // no later than the foreground interval after that timer was set (#330 N3). Not while a run
      // goes on: it sets the next timer itself when it ends, from the new interval (#341 N5).
      if (!woke || running !== null || timer === null || plainSince === null) return
      const since = plainSince
      schedule(Math.min(FOREGROUND_INTERVAL_MS, Math.max(0, since + FOREGROUND_INTERVAL_MS - nowMs())), true)
      plainSince = since
    },
    stop() {
      stopped = true
      if (timer !== null) clearTimer(timer)
      timer = null
    },
    runNow,
  }
}
