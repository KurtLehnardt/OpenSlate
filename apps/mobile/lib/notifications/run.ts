/**
 * The pending notifications of this app, planned again from the database. Without React, because an app that iOS starts in
 * the background for a command has no screen.
 */
import { getDb, getRepos } from '../db/client'
import { loadTimeFormat } from '../time-format-store'
import { eventWindow } from './build-plan'
import { createRescheduler, type RescheduleResult } from './reschedule'
import { notificationScheduler } from './scheduler'

const rescheduler = createRescheduler({
  scheduler: notificationScheduler,
  // The household timezone comes from the households repo, never the device.
  async load(now) {
    const repos = await getRepos()
    const household = await repos.households.get()
    if (!household) return null // before onboarding there is nothing to remind about
    const prefs = await repos.notificationPrefs.get()
    if (!prefs.event_reminders && !prefs.task_digest) return { prefs, household, eventRows: [], tasks: [] }
    const win = eventWindow(now, household.timezone)
    const [eventRows, tasks, members] = await Promise.all([
      prefs.event_reminders ? repos.events.listRange(household.id, win.start, win.end) : Promise.resolve([]),
      prefs.task_digest ? repos.tasks.listWithCompletions(household.id) : Promise.resolve([]),
      prefs.task_digest ? repos.members.list(household.id) : Promise.resolve([]),
    ])
    return { prefs, household, eventRows, tasks, activeMemberIds: members.map((m) => m.id), timeFormat: await loadTimeFormat(await getDb()) }
  },
})

/**
 * Read the database, plan, and replace the OS's pending notifications.
 * While a screen is there, hooks/useNotificationScheduler.ts calls it. The
 * commands of Siri have none: after one that wrote, their bridge calls it, so
 * that an event has its reminder before the app is opened. Overlapping calls
 * are safe: only the newest one's result is applied.
 */
export function rescheduleNotifications(now = new Date()): Promise<RescheduleResult> {
  return rescheduler.run(now)
}

/**
 * Cancel every pending notification now and drop any reschedule in flight
 * (its reads may predate the change). Used by erase-all.
 */
export function cancelScheduledNotifications(): Promise<void> {
  return rescheduler.cancelAll()
}
