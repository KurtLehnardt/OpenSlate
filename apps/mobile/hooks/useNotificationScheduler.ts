import { useEffect } from 'react'
import { AppState, type AppStateStatus } from 'react-native'
import { subscribe } from '../lib/db/bus'
import { logError } from '../lib/logger'
import { affectsNotifications, createDebouncer } from '../lib/notifications/debounce'
import { rescheduleNotifications } from '../lib/notifications/run'
import { nextRescheduleAt } from '../lib/notifications/schedule-timer'
import { notificationScheduler } from '../lib/notifications/scheduler'

export { cancelScheduledNotifications, rescheduleNotifications } from '../lib/notifications/run'

const DEBOUNCE_MS = 1000

/**
 * Keeps the OS's pending local notifications in step with the database:
 * reschedules on mount, when the app returns to the foreground, and 1s after
 * the last change to events, tasks, notification prefs or the household.
 *
 * Mount it ONCE near the root, after the database is usable (the shell task
 * wires it into app/_layout.tsx; this hook is deliberately not mounted yet).
 * It never asks for permission: scheduling is a no-op until the user has
 * enabled notifications from Settings and granted the OS prompt.
 */
export function useNotificationScheduler(): void {
  useEffect(() => {
    notificationScheduler.installForegroundHandler()
    let active = true
    let timer: ReturnType<typeof setTimeout> | null = null

    const run = () => {
      if (!active) return
      const now = new Date()
      rescheduleNotifications(now)
        .then((result) => {
          if (!active || result.status === 'stale') return // a newer run owns the timer
          if (timer) clearTimeout(timer)
          timer = null
          if (result.status !== 'scheduled') return // nothing to refill; a db change re-runs us
          // An always-on iPad never leaves the foreground: refill the 60-slot
          // plan when its last notification has fired, and roll the window and
          // the digest at household midnight.
          const delay = nextRescheduleAt(result.plan, now, result.tz).getTime() - now.getTime()
          timer = setTimeout(run, delay)
        })
        .catch((err) => logError('notifications', err, { step: 'reschedule' }))
    }
    const debounced = createDebouncer(run, DEBOUNCE_MS)

    run()
    const unsubscribe = subscribe((table) => {
      if (affectsNotifications(table)) debounced.trigger()
    })
    const sub = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state === 'active') run()
    })

    return () => {
      active = false
      if (timer) clearTimeout(timer)
      debounced.cancel()
      unsubscribe()
      sub.remove()
    }
  }, [])
}
