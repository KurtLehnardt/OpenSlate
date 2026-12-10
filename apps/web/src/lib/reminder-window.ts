import type { MemberSendResult } from '@/lib/push'

/**
 * When is an event reminder due?
 *
 * The notifications cron (`/api/cron/notifications`) is dispatched by pg_cron
 * every NOTIFICATIONS_CRON_INTERVAL_MINUTES (see supabase/migrations/00043).
 * A reminder is due on every run in its window, and `sent_notifications`
 * (UNIQUE on event_id, member_id, notification_type) makes sure only the first
 * successful run actually sends it. A reminder is never matched to one exact
 * minute: whichever run lands in its window first catches it up.
 *
 * The window for a reminder of `m` minutes is
 *
 *   (start - (m + REMINDER_EARLY_MARGIN_MINUTES),  start)
 *
 * i.e. it opens one cadence plus one minute of dispatch grace BEFORE the
 * stated reminder time. With runs every 5 minutes and dispatch latency under a
 * minute, the first run in the window always lands at or before `start - m`.
 * So a reminder is never later than its stated time, and is at most
 * REMINDER_EARLY_MARGIN_MINUTES early. Early beats late for a family calendar.
 *
 * Runs after the first one in the window are retries: if a push fails, no
 * receipt is written (see `shouldRecordReminderReceipt`) and the next run
 * tries again, until the event starts.
 *
 * Not covered: an event created, or given a reminder, after its window has
 * opened is sent on the next run, which can be up to one cadence later than
 * `start - m`; one created less than about one cadence before its start can
 * start before any run sees it, and gets no reminder.
 */

/** pg_cron schedule of `skylite-notifications`: `*\/5 * * * *`. */
export const NOTIFICATIONS_CRON_INTERVAL_MINUTES = 5

/** Allowance for pg_net and function start-up latency on each dispatch. */
export const REMINDER_DISPATCH_GRACE_MINUTES = 1

/** How far before its stated time a reminder may be sent. */
export const REMINDER_EARLY_MARGIN_MINUTES =
  NOTIFICATIONS_CRON_INTERVAL_MINUTES + REMINDER_DISPATCH_GRACE_MINUTES

/** Largest reminder offered by the web and mobile UIs ("1 hour before"). */
export const MAX_REMINDER_MINUTES = 60

/** How far ahead the cron must look for events whose window may be open. */
export const REMINDER_QUERY_HORIZON_MINUTES = MAX_REMINDER_MINUTES + REMINDER_EARLY_MARGIN_MINUTES

const MINUTE_MS = 60 * 1000

/** True when the event has not started and its reminder window has opened. */
export function isReminderDue(startTime: Date, reminderMinutes: number, now: Date): boolean {
  const msUntilStart = startTime.getTime() - now.getTime()
  if (msUntilStart <= 0) return false
  const leadMinutes = Math.max(reminderMinutes, 0) + REMINDER_EARLY_MARGIN_MINUTES
  return msUntilStart <= leadMinutes * MINUTE_MS
}

/**
 * Whole minutes until the event starts, at least 1. Used in the push body
 * instead of `reminder_minutes`, because a reminder can go out a few minutes
 * before its stated time.
 */
export function minutesUntilStart(startTime: Date, now: Date): number {
  return Math.max(1, Math.round((startTime.getTime() - now.getTime()) / MINUTE_MS))
}

/**
 * Whether a send counts as done, so a `sent_notifications` receipt is written
 * and later runs skip it. Recorded when at least one device got the push, or
 * when there was nothing to deliver to (no live subscriptions). NOT recorded
 * when the subscription lookup failed or every live send failed, so the
 * reminder stays eligible and the next run retries it.
 */
export function shouldRecordReminderReceipt(result: MemberSendResult): boolean {
  if (result.lookupFailed) return false
  return result.delivered > 0 || result.failed === 0
}
