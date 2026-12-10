/**
 * When is an event reminder due?
 *
 * The notifications cron (`/api/cron/notifications`) is dispatched by pg_cron
 * every NOTIFICATIONS_CRON_INTERVAL_MINUTES (see supabase/migrations/00043).
 * A reminder is due on every run between its reminder time and the event start;
 * `sent_notifications` (UNIQUE on event_id, member_id, notification_type) makes
 * sure only the first of those runs actually sends it. So a reminder is never
 * matched to one exact minute: it is caught up by whichever run lands first in
 * its window.
 *
 * That only works if every window is wider than the gap between runs. The
 * window for a reminder of `m` minutes is `m` minutes wide, and the UI offers
 * 5, 10, 15, 30 and 60. A 5-minute window and a 5-minute cadence leave no room
 * for dispatch latency (pg_net, a cold function), and the API accepts any
 * integer, so a 1- to 4-minute reminder would be narrower still. Every window
 * is therefore at least one cadence plus one minute of grace wide: reminders
 * shorter than that are sent up to that many minutes before the start instead
 * of risking no reminder at all. Reminders of 6 minutes or more keep their
 * exact semantics: sent on the first run at or after the reminder time.
 */

/** pg_cron schedule of `skylite-notifications`: `*\/5 * * * *`. */
export const NOTIFICATIONS_CRON_INTERVAL_MINUTES = 5

/** Allowance for pg_net and function start-up latency on each dispatch. */
export const REMINDER_DISPATCH_GRACE_MINUTES = 1

/** Narrowest reminder window, so that every window contains at least one run. */
export const MIN_REMINDER_LEAD_MINUTES =
  NOTIFICATIONS_CRON_INTERVAL_MINUTES + REMINDER_DISPATCH_GRACE_MINUTES

const MINUTE_MS = 60 * 1000

/** True when the event has not started and its (widened) reminder window has opened. */
export function isReminderDue(startTime: Date, reminderMinutes: number, now: Date): boolean {
  const msUntilStart = startTime.getTime() - now.getTime()
  if (msUntilStart <= 0) return false
  const leadMinutes = Math.max(reminderMinutes, MIN_REMINDER_LEAD_MINUTES)
  return msUntilStart <= leadMinutes * MINUTE_MS
}

/**
 * Whole minutes until the event starts, at least 1. Used in the push body
 * instead of `reminder_minutes`, because with a 5-minute cadence a reminder can
 * go out a few minutes after its nominal time.
 */
export function minutesUntilStart(startTime: Date, now: Date): number {
  return Math.max(1, Math.round((startTime.getTime() - now.getTime()) / MINUTE_MS))
}
