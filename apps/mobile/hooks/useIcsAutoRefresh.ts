import { useEffect } from 'react'
import { AppState } from 'react-native'
import { getIcsRefresher } from '../components/external-calendar/icsRuntime'
import { STALE_AFTER_MS } from '../lib/external-calendar/ics/refresh'

/**
 * Keeps calendar subscriptions current while the app is open (R6): when the app
 * comes to the foreground, and every 30 minutes while it stays there, each stale
 * subscription is refreshed. No background task: nothing runs while the app is in
 * the background, and the timer is stopped then. `enabled` is false until the
 * household exists.
 */
export function useIcsAutoRefresh(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return
    let timer: ReturnType<typeof setInterval> | null = null
    const abort = new AbortController()
    const run = () => {
      getIcsRefresher()
        .refreshStale({ signal: abort.signal })
        .catch(() => undefined)
    }
    const start = () => {
      run()
      if (timer === null) timer = setInterval(run, STALE_AFTER_MS)
    }
    const stop = () => {
      if (timer !== null) clearInterval(timer)
      timer = null
    }
    if (AppState.currentState === 'active') start()
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') start()
      else stop()
    })
    return () => {
      sub.remove()
      stop()
      abort.abort()
    }
  }, [enabled])
}
