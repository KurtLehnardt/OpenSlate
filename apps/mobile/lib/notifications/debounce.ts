/** Pure helpers for useNotificationScheduler (kept out of the hook so tests need no React). */
import { ALL_TABLES } from '../db/bus'

/** Tables whose changes can alter the notification plan. */
export const RESCHEDULE_TABLES: readonly string[] = [
  'events',
  'tasks',
  // A completion removes a task from today's digest (and ends a one-off task).
  'task_completions',
  'notification_prefs',
  // The timezone lives on the household.
  'households',
  // A removed member no longer owes a shared chore, so it leaves the digest.
  'members',
]

/** Does a db bus table name call for a reschedule? ('*' = everything changed.) */
export function affectsNotifications(table: string): boolean {
  return table === ALL_TABLES || RESCHEDULE_TABLES.includes(table)
}

export interface Debouncer {
  /** (Re)start the timer; `fn` runs once, `ms` after the LAST call. */
  trigger(): void
  /** Drop a pending run. */
  cancel(): void
}

export function createDebouncer(fn: () => void, ms: number): Debouncer {
  let timer: ReturnType<typeof setTimeout> | null = null
  return {
    trigger() {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        fn()
      }, ms)
    },
    cancel() {
      if (timer) clearTimeout(timer)
      timer = null
    },
  }
}
