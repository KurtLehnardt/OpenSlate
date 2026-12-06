import { useEffect } from 'react'
import { AppState, type AppStateStatus } from 'react-native'
import { getRepos } from '../lib/db/client'
import { subscribe } from '../lib/db/bus'
import { toWallClock } from '../lib/wallclock'
import { logError } from '../lib/logger'
import { affectsNotifications, createDebouncer } from '../lib/notifications/debounce'
import { expandOccurrences, type StoredEvent } from '../lib/notifications/occurrences'
import { DEFAULT_WINDOW_DAYS, planNotifications } from '../lib/notifications/planner'
import { notificationScheduler, type Scheduler } from '../lib/notifications/scheduler'

const DEBOUNCE_MS = 1000
const DAY_MS = 86_400_000
/** Reminders can lead the event by days; look this far past the window for their events. */
const LOOKAHEAD_EXTRA_DAYS = 2

/**
 * Read the database, plan, and replace the OS's pending notifications.
 * Exported for the shell (e.g. to reschedule right after the user grants
 * permission); the hook below calls it for you.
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

  const tz = household.timezone
  const rangeStart = toWallClock(now, tz)
  const rangeEnd = toWallClock(new Date(now.getTime() + (DEFAULT_WINDOW_DAYS + LOOKAHEAD_EXTRA_DAYS) * DAY_MS), tz)

  const [stored, tasks] = await Promise.all([
    prefs.event_reminders ? repos.events.listRange(household.id, rangeStart, rangeEnd) : Promise.resolve([]),
    prefs.task_digest ? repos.tasks.list(household.id) : Promise.resolve([]),
  ])

  const events = expandOccurrences(stored as StoredEvent[], rangeStart, rangeEnd)
  const plan = planNotifications({
    events,
    tasks: tasks.map((t) => ({ id: t.id, title: t.title })),
    prefs,
    now,
    tz,
    household,
  })
  await scheduler.schedulePlan(plan)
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
