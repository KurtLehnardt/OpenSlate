/**
 * Everything between the database rows and the planner, pure: expands the
 * events with the SAME expansion the calendar uses (lib/recurrence
 * expandEventRows: exdates and override rows honoured, occurrence ids), in the
 * household timezone, then plans. The hook only fetches the rows and calls
 * this.
 */
import type { EventRecord, HouseholdRecord, NotificationPrefsRecord, TaskRecord } from '../db/rows'
import { expandEventRows } from '../recurrence'
import { toWallClock } from '../wallclock'
import { DEFAULT_WINDOW_DAYS, planNotifications, type PlannedNotification, type PlannerEvent } from './planner'

const DAY_MS = 86_400_000
/** Reminders can lead their event by days; look this far past the window for events. */
export const LOOKAHEAD_EXTRA_DAYS = 2

/** Wall-clock [start, end) in the household timezone the events must be fetched and expanded for. */
export function eventWindow(now: Date, tz: string, windowDays = DEFAULT_WINDOW_DAYS): { start: string; end: string } {
  return {
    start: toWallClock(now, tz),
    end: toWallClock(new Date(now.getTime() + (windowDays + LOOKAHEAD_EXTRA_DAYS) * DAY_MS), tz),
  }
}

export interface BuildPlanInput {
  /** events.listRange rows for eventWindow(): masters, overrides and single events. */
  eventRows: readonly EventRecord[]
  tasks: readonly Pick<TaskRecord, 'id' | 'title'>[]
  prefs: NotificationPrefsRecord
  household: Pick<HouseholdRecord, 'timezone' | 'sleep_start' | 'sleep_end'>
  now: Date
}

export function buildNotificationPlan(input: BuildPlanInput): PlannedNotification[] {
  const { prefs, household, now } = input
  const tz = household.timezone
  const win = eventWindow(now, tz)
  const events: PlannerEvent[] = prefs.event_reminders
    ? expandEventRows(input.eventRows, win.start, win.end).map((o) => ({
        id: o.id, // occurrence id for series entries, so the app can open that occurrence
        title: o.title,
        start_time: o.start_time,
        all_day: !!o.all_day,
        reminder_minutes: o.reminder_minutes,
        location: o.location,
      }))
    : []
  return planNotifications({
    events,
    tasks: prefs.task_digest ? input.tasks.map((t) => ({ id: t.id, title: t.title })) : [],
    prefs,
    now,
    tz,
    household,
  })
}
