import { toHouseholdTime } from '@openslate/shared'

/**
 * Calendar-day helpers for the mobile app.
 *
 * `task_completions.completed_at` is stored as a UTC instant. Deciding whether
 * a task is "done today" therefore means picking a *day boundary*, and the two
 * screens that ask the question were picking different ones:
 *
 *   - `useTasksQuery` sliced the ISO string (`completed_at.split('T')[0]`),
 *     which reads the **UTC** day.
 *   - `app/task/[id].tsx` built a key from `getFullYear()/getMonth()/getDate()`,
 *     which reads the **device-local** day.
 *
 * Between 00:00 UTC and local midnight those two disagree, so the tasks list
 * and the task detail screen showed different completion states for the same
 * task — and the detail screen's "Mark Done" button re-enabled itself for a
 * task the list already considered finished.
 *
 * Both now go through `householdDateKey`, which follows the convention
 * `components/calendar/MonthView.tsx` already established: re-express the UTC
 * instant as wall-clock time in the household's timezone so that two members in
 * different zones agree about which day something happened on. When no
 * household timezone is available the device's own zone is used, which is
 * still strictly better than UTC.
 */

/** `YYYY-MM-DD` built from a Date's *local* calendar fields (never UTC). */
function localDateKey(date: Date): string {
  const y = date.getFullYear()
  const m = (date.getMonth() + 1).toString().padStart(2, '0')
  const d = date.getDate().toString().padStart(2, '0')
  return `${y}-${m}-${d}`
}

/**
 * The calendar day `date` falls on, as seen from the household's timezone.
 *
 * @param date     any Date (typically parsed from a stored UTC ISO string)
 * @param timezone IANA zone from `households.timezone`; falsy or invalid zones
 *                 fall back to the device's local zone rather than throwing.
 */
export function householdDateKey(date: Date, timezone?: string | null): string {
  if (Number.isNaN(date.getTime())) return ''
  if (!timezone) return localDateKey(date)
  try {
    return localDateKey(toHouseholdTime(date, timezone))
  } catch {
    // Intl rejects unknown zone identifiers; a stale or hand-edited
    // `households.timezone` must not break the tasks list.
    return localDateKey(date)
  }
}

/** Today's `YYYY-MM-DD` in the household's timezone. */
export function householdTodayKey(timezone?: string | null): string {
  return householdDateKey(new Date(), timezone)
}

/**
 * Whether any of `completedAt` (UTC ISO strings) falls on the household's
 * current calendar day.
 */
export function isCompletedOnHouseholdToday(
  completedAt: readonly string[],
  timezone?: string | null
): boolean {
  if (completedAt.length === 0) return false
  const today = householdTodayKey(timezone)
  return completedAt.some((iso) => householdDateKey(new Date(iso), timezone) === today)
}
