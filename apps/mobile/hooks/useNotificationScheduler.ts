import { useEffect } from 'react'
import { AppState, type AppStateStatus } from 'react-native'
import { getRepos } from '../lib/db/client'
import { subscribe } from '../lib/db/bus'
import { logError } from '../lib/logger'
import { buildNotificationPlan, eventWindow } from '../lib/notifications/build-plan'
import { affectsNotifications, createDebouncer } from '../lib/notifications/debounce'
import { notificationScheduler, type Scheduler } from '../lib/notifications/scheduler'

const DEBOUNCE_MS = 1000

/**
 * Read the database, plan, and replace the OS's pending notifications.
 * Exported for the shell (e.g. to reschedule right after the user grants
 * permission); the hook below calls it for you. The household timezone comes
 * from the households repo, never the device.
 */
export async function rescheduleNotifications(scheduler: Scheduler = notificationScheduler, now = new Date()): Promise<void> {
  const repos = await getRepos()
  const household = await repos.households.get()
  if (!household) return // before onboarding there is nothing to remind about
  const prefs = await repos.notificationPrefs.get()

  if (!prefs.event_reminders && !prefs.task_digest) {
    await scheduler.cancelAll()
    return
  }

  const win = eventWindow(now, household.timezone)
  const [eventRows, tasks] = await Promise.all([
    prefs.event_reminders ? repos.events.listRange(household.id, win.start, win.end) : Promise.resolve([]),
    prefs.task_digest ? repos.tasks.list(household.id) : Promise.resolve([]),
  ])
  await scheduler.schedulePlan(buildNotificationPlan({ eventRows, tasks, prefs, household, now }))
}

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
export function useNotificationScheduler(scheduler: Scheduler = notificationScheduler): void {
  useEffect(() => {
    scheduler.installForegroundHandler()
    let active = true
    const run = () => {
      if (!active) return
      rescheduleNotifications(scheduler).catch((err) => logError('notifications', err, { step: 'reschedule' }))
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
      debounced.cancel()
      unsubscribe()
      sub.remove()
    }
  }, [scheduler])
}
