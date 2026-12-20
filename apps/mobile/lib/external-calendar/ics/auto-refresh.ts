/**
 * The automatic refresh schedule (R6), with its clock and the app state
 * injected so it can be tested: refresh when the app comes to the foreground
 * and every 30 minutes while it stays there (only while a subscription is enabled). Nothing runs while the app is in
 * the background: the timer is stopped then, and there are no background tasks.
 */
import { STALE_AFTER_MS } from './refresh'

export interface AutoRefreshDeps {
  /** Refreshes the stale subscriptions (lib/external-calendar/ics/refresh.ts refreshStale). */
  refreshStale: () => Promise<unknown>
  /** The current app state ('active', 'inactive', 'background'). */
  getState: () => string
  subscribe: (onChange: (state: string) => void) => { remove: () => void }
  setInterval: (fn: () => void, ms: number) => unknown
  clearInterval: (handle: unknown) => void
  periodMs?: number
  /**
   * Whether any subscription is enabled. With none, the app comes to the
   * foreground and refreshes nothing, and no 30-minute timer runs (the caller
   * starts the schedule again when one is enabled). Default: true.
   */
  hasEnabled?: () => boolean
}

/** Starts the schedule. Returns the function that stops it (listener and timer). */
export function startAutoRefresh(deps: AutoRefreshDeps): () => void {
  const period = deps.periodMs ?? STALE_AFTER_MS
  let timer: unknown = null
  let stopped = false
  const run = () => {
    deps.refreshStale().catch(() => undefined)
  }
  const begin = () => {
    if (stopped || timer !== null) return
    run()
    if (deps.hasEnabled && !deps.hasEnabled()) return
    timer = deps.setInterval(run, period)
  }
  const pause = () => {
    if (timer !== null) deps.clearInterval(timer)
    timer = null
  }
  if (deps.getState() === 'active') begin()
  const sub = deps.subscribe((state) => (state === 'active' ? begin() : pause()))
  return () => {
    stopped = true
    sub.remove()
    pause()
  }
}
