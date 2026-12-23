import { useCallback, useEffect, useState } from 'react'
import { householdSyncRuntime, startHouseholdSync, type SyncRuntime, type SyncView } from '../components/sync/syncRuntime'
import { logError } from '../lib/logger'

/**
 * Start household sync once the app shell is ready (app/_layout.tsx). In a build
 * without household sync this does nothing at all (components/sync/syncRuntime.ts).
 */
export function useHouseholdSyncStart(ready: boolean): void {
  useEffect(() => {
    if (ready) void startHouseholdSync()
  }, [ready])
}

/** How often the view is read again while a run is under way (the upload's progress). */
const RUNNING_POLL_MS = 1_000

/**
 * The runtime and what Settings, Household sharing shows, read again after every run
 * and action, and every second while a run (the first upload, a Replace) goes on.
 */
export function useHouseholdSyncView(): { runtime: SyncRuntime | null; view: SyncView | null; refresh: () => Promise<void> } {
  const [runtime, setRuntime] = useState<SyncRuntime | null>(() => householdSyncRuntime())
  const [view, setView] = useState<SyncView | null>(null)

  useEffect(() => {
    let alive = true
    void startHouseholdSync().then((rt) => {
      if (alive) setRuntime(rt)
    })
    return () => {
      alive = false
    }
  }, [])

  const refresh = useCallback(async () => {
    if (!runtime) return
    try {
      setView(await runtime.view())
    } catch (err) {
      logError('sync', err, { op: 'view' })
    }
  }, [runtime])

  useEffect(() => {
    if (!runtime) return undefined
    void refresh()
    return runtime.subscribe(() => void refresh())
  }, [runtime, refresh])

  const running = view?.running === true || view?.upload != null
  useEffect(() => {
    if (!running) return undefined
    const timer = setInterval(() => void refresh(), RUNNING_POLL_MS)
    return () => clearInterval(timer)
  }, [running, refresh])

  return { runtime, view, refresh }
}
