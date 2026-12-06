/**
 * Pure planner for local notifications. No React, no expo, no database.
 *
 * Input is what the screens already have: event OCCURRENCES (recurring series
 * already expanded by the caller, see occurrences.ts), tasks, the device's
 * notification prefs, `now` and the household timezone. Output is the list of
 * notifications to hand to the OS, earliest first.
 *
 * Rules:
 *   - Rolling window: fire times in (now, now + windowDays days].
 *   - Cap: at most MAX_NOTIFICATIONS (60). iOS keeps only 64 pending local
 *     notifications; the margin is for anything else the app schedules.
 *   - Event reminder fires `reminder_minutes` before the event (the event's
 *     own value, else prefs.event_reminder_minutes). All-day events remind at
 *     ALL_DAY_REMINDER_TIME on the day itself.
 *   - Daily digest at prefs.task_digest_time in the household timezone, one
 *     per day of the window, skipped when there are no tasks.
 *   - Quiet hours: prefs.quiet_hours_start/end when both are set, else the
 *     household's sleep_start/sleep_end. A notification that would fire inside
 *     the window is pushed to the window's end. An event reminder whose pushed
 *     time would be after the event has started is dropped instead (a
 *     "starts in 15 minutes" alert after the start is noise).
 *   - All wall-clock handling goes through lib/wallclock with the explicit
 *     household timezone, so DST days come out right.
 */
import { parseWallClock, toWallClock } from '../wallclock'

/** iOS caps pending local notifications at 64; stay below it. */
export const MAX_NOTIFICATIONS = 60
export const DEFAULT_WINDOW_DAYS = 7
export const ALL_DAY_REMINDER_TIME = '09:00'
export const DEFAULT_DIGEST_TIME = '08:00'

const DAY_MS = 86_400_000
const MINUTE_MS = 60_000

/** One occurrence of an event (a recurring series arrives already expanded). */
export interface PlannerEvent {
  id: string
  title: string
  /** Wall-clock 'YYYY-MM-DDTHH:mm:ss' in the household timezone. */
  start_time: string
  all_day: boolean
  /** Minutes before the start; null means use prefs.event_reminder_minutes. */
  reminder_minutes: number | null
  location?: string | null
}

export interface PlannerTask {
  id: string
  title: string
}

/** The subset of notification_prefs the planner reads. */
export interface PlannerPrefs {
  event_reminders: boolean
  event_reminder_minutes: number
  task_digest: boolean
  /** 'HH:mm' in the household timezone. */
  task_digest_time: string
  quiet_hours_start: string | null
  quiet_hours_end: string | null
}

export interface PlannerHousehold {
  sleep_start: string | null
  sleep_end: string | null
}

export type NotificationKind = 'event' | 'digest'

export interface PlannedNotification {
  /** Stable across plans: same occurrence, same identifier. */
  id: string
  fireAt: Date
  title: string
  body: string
  data: { kind: NotificationKind; eventId?: string; day?: string }
}

export interface PlanInput {
  events: readonly PlannerEvent[]
  tasks: readonly PlannerTask[]
  prefs: PlannerPrefs
  now: Date
  /** Household timezone (IANA). */
  tz: string
  /** Household sleep window, used when the prefs set no quiet hours. */
  household?: PlannerHousehold | null
  limit?: number
  windowDays?: number
}

/** Prefs a fresh install behaves with (mirrors the notification_prefs defaults). */
export const DEFAULT_PLANNER_PREFS: PlannerPrefs = {
  event_reminders: true,
  event_reminder_minutes: 15,
  task_digest: true,
  task_digest_time: DEFAULT_DIGEST_TIME,
  quiet_hours_start: null,
  quiet_hours_end: null,
}

const pad = (n: number) => String(n).padStart(2, '0')

/** 'HH:mm' or 'HH:mm:ss' -> minutes since midnight, or null when malformed. */
export function parseTimeOfDay(value: string | null | undefined): number | null {
  if (typeof value !== 'string') return null
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(value.trim())
  if (!m) return null
  const h = Number(m[1])
  const mi = Number(m[2])
  if (h > 23 || mi > 59) return null
  return h * 60 + mi
}

export interface QuietWindow {
  /** Minutes since midnight. start > end means the window crosses midnight. */
  start: number
  end: number
}

/** Prefs override the household sleep window; incomplete or empty windows mean none. */
export function resolveQuietWindow(prefs: PlannerPrefs, household?: PlannerHousehold | null): QuietWindow | null {
  const fromPrefs = windowOf(prefs.quiet_hours_start, prefs.quiet_hours_end)
  if (fromPrefs) return fromPrefs
  // Only fall back when the prefs set no quiet hours at all.
  if (prefs.quiet_hours_start || prefs.quiet_hours_end) return null
  return windowOf(household?.sleep_start, household?.sleep_end)
}

function windowOf(a: string | null | undefined, b: string | null | undefined): QuietWindow | null {
  const start = parseTimeOfDay(a)
  const end = parseTimeOfDay(b)
  if (start === null || end === null || start === end) return null
  return { start, end }
}

/** Calendar day 'YYYY-MM-DD' plus `n` days (pure calendar arithmetic, no zone). */
function addDays(day: string, n: number): string {
  const [y, mo, d] = day.split('-').map(Number)
  const t = new Date(Date.UTC(y, mo - 1, d + n))
  return `${t.getUTCFullYear().toString().padStart(4, '0')}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`
}

const atTime = (day: string, minutes: number) => `${day}T${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}:00`

/**
 * When is `fire` allowed to go off? Returns `fire` itself outside quiet hours,
 * else the instant the window ends.
 */
export function afterQuietHours(fire: Date, win: QuietWindow | null, tz: string): Date {
  if (!win) return fire
  const wall = toWallClock(fire, tz)
  const day = wall.slice(0, 10)
  const minutes = Number(wall.slice(11, 13)) * 60 + Number(wall.slice(14, 16))
  const overnight = win.start > win.end
  const inside = overnight ? minutes >= win.start || minutes < win.end : minutes >= win.start && minutes < win.end
  if (!inside) return fire
  const endDay = overnight && minutes >= win.start ? addDays(day, 1) : day
  const end = parseWallClock(atTime(endDay, win.end), tz)
  if (end.getTime() > fire.getTime()) return end
  // Ambiguous fall-back hour: the wall time resolved to its first occurrence,
  // which is already behind us. Walk forward by the wall-clock minutes left.
  return new Date(fire.getTime() + Math.max(1, win.end - minutes) * MINUTE_MS)
}

function formatLead(minutes: number): string {
  if (minutes <= 0) return 'Starting now'
  if (minutes < 60) return `Starts in ${minutes} min`
  if (minutes % 60 === 0) {
    const h = minutes / 60
    return h === 1 ? 'Starts in 1 hour' : h < 48 ? `Starts in ${h} hours` : `Starts in ${h / 24} days`
  }
  return `Starts in ${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

function formatClock(wall: string): string {
  const h = Number(wall.slice(11, 13))
  const mi = wall.slice(14, 16)
  const suffix = h >= 12 ? 'PM' : 'AM'
  return `${h % 12 === 0 ? 12 : h % 12}:${mi} ${suffix}`
}

function eventBody(ev: PlannerEvent, lead: number): string {
  const when = ev.all_day ? 'All day today' : `${formatLead(lead)} (${formatClock(ev.start_time)})`
  return ev.location ? `${when} - ${ev.location}` : when
}

function digestBody(tasks: readonly PlannerTask[]): string {
  const shown = tasks.slice(0, 3).map((t) => t.title)
  const more = tasks.length - shown.length
  const list = shown.join(', ') + (more > 0 ? ` and ${more} more` : '')
  return `${tasks.length} ${tasks.length === 1 ? 'task' : 'tasks'}: ${list}`
}

/** Plan up to `limit` notifications, earliest first. Never throws on bad rows; it skips them. */
export function planNotifications(input: PlanInput): PlannedNotification[] {
  const { events, tasks, prefs, now, tz } = input
  const limit = Math.min(input.limit ?? MAX_NOTIFICATIONS, MAX_NOTIFICATIONS)
  const windowDays = input.windowDays ?? DEFAULT_WINDOW_DAYS
  const nowMs = now.getTime()
  const endMs = nowMs + windowDays * DAY_MS
  const quiet = resolveQuietWindow(prefs, input.household)
  const byId = new Map<string, PlannedNotification>()

  const inWindow = (d: Date) => d.getTime() > nowMs && d.getTime() <= endMs

  if (prefs.event_reminders) {
    for (const ev of events) {
      try {
        const id = `event:${ev.id}:${ev.start_time}`
        let fire: Date
        let deadline: number
        let lead = 0
        if (ev.all_day) {
          const day = ev.start_time.slice(0, 10)
          fire = parseWallClock(`${day}T${ALL_DAY_REMINDER_TIME}:00`, tz)
          deadline = parseWallClock(`${addDays(day, 1)}T00:00:00`, tz).getTime()
        } else {
          const start = parseWallClock(ev.start_time, tz)
          lead = Math.max(0, ev.reminder_minutes ?? prefs.event_reminder_minutes)
          fire = new Date(start.getTime() - lead * MINUTE_MS)
          deadline = start.getTime()
        }
        // Past reminders are dropped as they are; only upcoming ones get pushed.
        if (fire.getTime() <= nowMs) continue
        const pushed = afterQuietHours(fire, quiet, tz)
        if (pushed.getTime() > deadline || !inWindow(pushed)) continue
        byId.set(id, {
          id,
          fireAt: pushed,
          title: ev.title,
          body: eventBody(ev, lead),
          data: { kind: 'event', eventId: ev.id },
        })
      } catch {
        // A malformed wall-clock string or zone must not take the others down.
      }
    }
  }

  if (prefs.task_digest && tasks.length > 0) {
    const digestMinutes = parseTimeOfDay(prefs.task_digest_time) ?? parseTimeOfDay(DEFAULT_DIGEST_TIME)!
    const today = toWallClock(now, tz).slice(0, 10)
    const body = digestBody(tasks)
    // windowDays + 1 days cover a window that ends mid-day; inWindow trims.
    for (let i = 0; i <= windowDays; i++) {
      const day = addDays(today, i)
      const fire = afterQuietHours(parseWallClock(atTime(day, digestMinutes), tz), quiet, tz)
      if (fire.getTime() <= nowMs || !inWindow(fire)) continue
      const id = `digest:${day}`
      byId.set(id, { id, fireAt: fire, title: 'Tasks for today', body, data: { kind: 'digest', day } })
    }
  }

  return [...byId.values()]
    .sort((a, b) => a.fireAt.getTime() - b.fireAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, limit)
}
