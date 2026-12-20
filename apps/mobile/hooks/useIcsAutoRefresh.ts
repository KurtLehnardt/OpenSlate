import { useEffect } from 'react'
import { AppState } from 'react-native'
import { getIcsRefresher } from '../components/external-calendar/icsRuntime'
import { startAutoRefresh } from '../lib/external-calendar/ics/auto-refresh'

/**
 * Keeps calendar subscriptions current while the app is open (R6): when the app
 * comes to the foreground, and every 30 minutes while it stays there, each stale
 * subscription is refreshed (schedule in lib/external-calendar/ics/auto-refresh.ts).
 * No background task: nothing runs while the app is in the background.
 * `enabled` is false until the household exists.
 */
export function useIcsAutoRefresh(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return
    const abort = new AbortController()
    const stop = startAutoRefresh({
      refreshStale: () => getIcsRefresher().refreshStale({ signal: abort.signal }),
      getState: () => AppState.currentState,
      subscribe: (onChange) => AppState.addEventListener('change', onChange),
      setInterval: (fn, ms) => setInterval(fn, ms),
      clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
    })
    return () => {
      stop()
      abort.abort()
    }
  }, [enabled])
}
