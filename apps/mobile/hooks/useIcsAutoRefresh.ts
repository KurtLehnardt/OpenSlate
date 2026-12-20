import { useEffect } from 'react'
import { AppState } from 'react-native'
import { getIcsRefresher } from '../components/external-calendar/icsRuntime'
import { useIcsSubscriptionsQuery } from './queries/useIcsSubscriptionsQuery'
import { startAutoRefresh } from '../lib/external-calendar/ics/auto-refresh'

/**
 * Keeps calendar subscriptions current while the app is open (R6): when the app
 * comes to the foreground, and every 30 minutes while it stays there, each stale
 * subscription is refreshed (schedule in lib/external-calendar/ics/auto-refresh.ts).
 * No background task: nothing runs while the app is in the background, and with
 * no enabled subscription there is no timer at all.
 * `enabled` is false until the household exists.
 *
 * When the screen goes away the schedule stops and its request is cancelled; that
 * cancel is not a failure of the calendar and is never recorded as one.
 */
export function useIcsAutoRefresh(enabled: boolean): void {
  const { data } = useIcsSubscriptionsQuery()
  const anyEnabled = !!data?.some((s) => s.enabled)
  useEffect(() => {
    if (!enabled || !anyEnabled) return
    const abort = new AbortController()
    const stop = startAutoRefresh({
      refreshStale: () => getIcsRefresher().refreshStale({ signal: abort.signal }),
      getState: () => AppState.currentState,
      subscribe: (onChange) => AppState.addEventListener('change', onChange),
      setInterval: (fn, ms) => setInterval(fn, ms),
      clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
      hasEnabled: () => anyEnabled,
    })
    return () => {
      stop()
      abort.abort()
    }
  }, [enabled, anyEnabled])
}
