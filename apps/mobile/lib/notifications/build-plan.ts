/**
 * Everything between the database rows and the planner, pure: expands the
 * events with the SAME expansion the calendar uses (lib/recurrence
 * expandEventRows: exdates and override rows honoured, occurrence ids), in the
 * household timezone, then plans. The hook only fetches the rows and calls
 * this.
 */
import type { EventRecord, HouseholdRecord, NotificationPrefsRecord, TaskCompletionRecord, TaskRecord, TaskScheduleFields } from '../db/rows'
import type { TimeFormatPreference } from '../dates'
import { expandEventRows } from '../recurrence'
import { householdDayWindow } from '../taskDay'
import { toWallClock } from '../wallclock'
import { DEFAULT_WINDOW_DAYS, planNotifications, type PlannedNotification, type PlannerEvent, type PlannerTask } from './planner'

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

/** A task row with its completions (tasks.listWithCompletions, no `since`). */
export type PlanTask = Pick<TaskRecord, 'id' | 'title' | 'recurrence' | 'created_at'> &
  Partial<TaskScheduleFields> & {
    completions: readonly (Pick<TaskCompletionRecord, 'completed_at'> & { status?: TaskCompletionRecord['status'] })[]
    /** Newest 'done' completion since the schedule started (schema v8); computed from `completions` when absent. */
    lastDoneAt?: string | null
    /** The same per member; computed from `completions` when absent. */
    lastDoneBy?: Record<string, string>
    /** UTC ISO; completions before it do not count (see TaskRecord). */
    schedule_from?: string | null
    assigned_member_id?: string | null
    memberIds?: readonly string[] | null
  }

export interface BuildPlanInput {
  /** events.listRange rows for eventWindow(): masters, overrides and single events. */
  eventRows: readonly EventRecord[]
  tasks: readonly PlanTask[]
  prefs: NotificationPrefsRecord
  household: Pick<HouseholdRecord, 'timezone'>
  now: Date
  /** How times in the text are written (the household's choice). */
  timeFormat?: TimeFormatPreference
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
    tasks: prefs.task_digest ? input.tasks.map((t) => toPlannerTask(t, tz, now)) : [],
    prefs,
    now,
    tz,
    timeFormat: input.timeFormat,
  })
}

function toPlannerTask(t: PlanTask, tz: string, now: Date): PlannerTask {
  const day = householdDayWindow(tz, now)
  // A skip (schema v8) handles today only; it is never "done" for a one-off.
  const done = t.completions.filter((c) => (c.status ?? 'done') === 'done')
  const counted = done.filter((c) => !t.schedule_from || c.completed_at >= t.schedule_from)
  const lastDoneBy: Record<string, string> = t.lastDoneBy ?? {}
  if (!t.lastDoneBy) {
    for (const c of counted as Array<{ completed_at: string; member_id?: string }>) {
      if (c.member_id && (lastDoneBy[c.member_id] === undefined || c.completed_at > lastDoneBy[c.member_id])) lastDoneBy[c.member_id] = c.completed_at
    }
  }
  const lastDoneAt =
    t.lastDoneAt !== undefined ? t.lastDoneAt : counted.reduce<string | null>((max, c) => (max === null || c.completed_at > max ? c.completed_at : max), null)
  return {
    id: t.id,
    title: t.title,
    recurrence: t.recurrence,
    created_at: t.created_at,
    done_ever: done.length > 0,
    done_today: t.completions.some((c) => c.completed_at >= day.startIso && c.completed_at < day.endIso),
    schedule: {
      recurrence: t.recurrence,
      created_at: t.created_at,
      time_block: t.time_block ?? null,
      due_date: t.due_date ?? null,
      due_time: t.due_time ?? null,
      end_date: t.end_date ?? null,
      repeat_mode: t.repeat_mode ?? 'schedule',
      repeat_every_days: t.repeat_every_days ?? null,
      lastDoneAt,
      lastDoneBy,
      assigned_member_id: t.assigned_member_id ?? null,
      memberIds: t.memberIds ?? null,
    },
  }
}
