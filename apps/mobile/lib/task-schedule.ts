/**
 * When a task is due (issues #245, #246; spec
 * docs/specs/routines-and-chore-scheduling.md, section 4). Pure logic, no
 * react-native import, so it stays unit-testable under plain node with a
 * fixed clock.
 *
 * Days are household calendar days, 'YYYY-MM-DD' keys in households.timezone
 * (the day lib/taskDay.ts uses for "done today"). A completion's day is the
 * household day its completed_at instant falls on. Day arithmetic is calendar
 * arithmetic on the keys (UTC date math), so a daylight saving change can
 * never move a day and "N days later" is always N calendar days. Repeats are
 * expanded by lib/recurrence.ts (rrule in floating UTC), exactly like the
 * calendar, so a weekly task and a weekly event fall on the same days.
 *
 * Four kinds of task:
 *   - legacy: no due date, a preset or no recurrence, schedule mode. Shows
 *     every day, as every task did before schema v9 (and every task that
 *     existed before the upgrade is one).
 *   - once: a due date and no repeat. Shows from its due date until the
 *     household day after it was done; carried over (overdue) until then.
 *   - schedule: a repeat on a schedule. Shows only on the days it falls on,
 *     from its anchor (due_date, or the day it was created) on.
 *   - completion: repeat N days after the last completion. Shows from its
 *     next due day on, carried over until done, and on the day it is done.
 * end_date (inclusive) ends every kind. A skip handles a task for its day
 * only: only 'done' rows move the "once" and "completion" anchors.
 */
import { readRule, ruleDates } from '@skylite/shared'
import type { CompletionStatus, TaskScheduleFields } from './db/rows'
import { assignedIds } from './member-assign'
import { describeCustomRepeat, formatRepeatDate, parseRepeat } from './event-repeat'
import { fastForwardSeries, floating, fromFloating, isSeriesOccurrence } from './recurrence'
import { deviceTimeZone, parseWallClock, toWallClock } from './wallclock'

export type ScheduleKind = 'legacy' | 'once' | 'schedule' | 'completion'

/** The task columns the schedule reads. */
export type ScheduleTask = Partial<TaskScheduleFields> & {
  recurrence: string | null
  /** UTC ISO; the anchor of a repeat without a due date. */
  created_at: string
}

/** Who a task is for (lastDoneFor); the same fields lib/member-assign reads. */
export interface ScheduleOwners {
  assigned_member_id?: string | null
  memberIds?: readonly string[] | null
}

/** The newest 'done' instant of each member since the schedule started ({memberId: UTC ISO}). */
export type LastDoneBy = Readonly<Record<string, string>>

export interface ScheduleCompletion {
  member_id: string
  /** UTC ISO instant. */
  completed_at: string
  /** Schema v9; absent means 'done'. */
  status?: CompletionStatus | null
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/
const PRESETS: Readonly<Record<string, string>> = {
  daily: 'RRULE:FREQ=DAILY',
  weekly: 'RRULE:FREQ=WEEKLY',
  monthly: 'RRULE:FREQ=MONTHLY',
}

/** Days searched for the next occurrence of a schedule (a yearly rule on Feb 29 is the extreme). */
const NEXT_SEARCH_DAYS = 4 * 366 + 1

/** The key `n` calendar days after `day` (negative goes back). */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

/** Whole calendar days from `a` to `b` (positive when b is later). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)
}

function usableZone(at: Date, tz: string): string {
  try {
    toWallClock(at, tz)
    return tz
  } catch {
    return deviceTimeZone()
  }
}

/** The household day an instant falls on, or null for an unreadable instant. */
export function dayOfInstant(iso: string | null | undefined, tz: string): string | null {
  if (!iso) return null
  const t = new Date(iso)
  if (Number.isNaN(t.getTime())) return null
  return toWallClock(t, usableZone(t, tz)).slice(0, 10)
}

const CANONICAL_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

/** The start instants of consecutive household days, to place many instants on a day without Intl per instant. */
interface DayIndex {
  tz: string
  days: string[]
  /** starts[i] is the UTC ISO start of days[i]; the last entry is the end of the last day. */
  starts: string[]
}

let lastDayIndex: (DayIndex & { today: string; back: number }) | null = null

function dayIndex(tz: string, today: string, back: number): DayIndex | null {
  if (lastDayIndex && lastDayIndex.tz === tz && lastDayIndex.today === today && lastDayIndex.back === back) return lastDayIndex
  try {
    const zone = usableZone(new Date(), tz)
    const days: string[] = []
    const starts: string[] = []
    for (let i = -back; i <= 1; i++) {
      const day = addDays(today, i)
      if (i < 1) days.push(day)
      starts.push(parseWallClock(`${day}T00:00:00`, zone).toISOString())
    }
    lastDayIndex = { tz, today, back, days, starts }
    return lastDayIndex
  } catch {
    return null
  }
}

/** The household day of `iso`, from `index` when it falls inside it (one string search), else dayOfInstant. */
function dayIn(index: DayIndex | null, iso: string, tz: string): string | null {
  if (index && CANONICAL_INSTANT.test(iso) && iso >= index.starts[0] && iso < index.starts[index.starts.length - 1]) {
    let lo = 0
    let hi = index.days.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (index.starts[mid] <= iso) lo = mid
      else hi = mid - 1
    }
    return index.days[lo]
  }
  return dayOfInstant(iso, tz)
}

const isDateKey = (v: unknown): v is string => typeof v === 'string' && DATE_KEY.test(v)

/**
 * The stored recurrence as one RRULE line, or null for no repeat. The presets
 * become their FREQ; an 'RRULE:' line (routines on chosen weekdays, built by
 * lib/event-repeat buildCustomRule) is kept; any other text, and a rule that
 * cannot be used (readRule), is no repeat.
 */
export function repeatRule(recurrence: string | null | undefined): string | null {
  const r = recurrence?.trim()
  if (!r || r === 'none') return null
  if (PRESETS[r]) return PRESETS[r]
  if (/^RRULE:/i.test(r)) {
    try {
      // The repeat of a task begins at midnight of its first day.
      readRule(r, new Date(0))
      return r
    } catch {
      return null
    }
  }
  return null
}

const isRRuleText = (recurrence: string | null | undefined) => /^RRULE:/i.test(recurrence?.trim() ?? '')

export function scheduleKind(task: ScheduleTask): ScheduleKind {
  if (task.repeat_mode === 'completion' && (task.repeat_every_days ?? 0) >= 1) return 'completion'
  const hasDate = isDateKey(task.due_date)
  const rule = repeatRule(task.recurrence)
  if (!hasDate && !(rule && isRRuleText(task.recurrence))) return 'legacy'
  if (!rule) return hasDate ? 'once' : 'legacy'
  return 'schedule'
}

/** The first day of the schedule: due_date, else the household day the task was created. */
export function anchorDay(task: ScheduleTask, tz: string): string {
  if (isDateKey(task.due_date)) return task.due_date
  return dayOfInstant(task.created_at, tz) ?? '1970-01-01'
}

/** Whether a 'schedule' task's repeat falls on `day` (anchor and end date included). */
export function scheduleOccursOn(task: ScheduleTask, day: string, tz: string): boolean {
  const rule = repeatRule(task.recurrence)
  if (!rule) return false
  const anchor = anchorDay(task, tz)
  if (day < anchor) return false
  if (isDateKey(task.end_date) && day > task.end_date) return false
  return isSeriesOccurrence({ start_time: `${anchor}T00:00:00`, recurrence_rule: rule }, `${day}T00:00:00`)
}

/**
 * The days in [from, to] (inclusive 'YYYY-MM-DD' keys) that an RRULE line
 * anchored on `anchor` falls on, never before the anchor, in order. Expanded
 * once with `ruleDates` in floating UTC (lib/recurrence.ts), so a daylight
 * saving change can never move a day. Shared by tasks (scheduleDays) and
 * repeating meals (lib/meal-series.ts), so the same rule falls on the same
 * days for both. An unusable rule has no days.
 */
export function ruleDays(rule: string, anchor: string, from: string, to: string): string[] {
  const out: string[] = []
  const first = from < anchor ? anchor : from
  if (first > to) return out
  try {
    const lo = floating(`${first}T00:00:00`)
    const hi = floating(`${to}T00:00:00`)
    const ff = fastForwardSeries(rule, `${anchor}T00:00:00`, lo)
    for (const d of ruleDates(ff.rule, floating(ff.start), lo, hi)) out.push(fromFloating(d).slice(0, 10))
  } catch {
    // an unusable rule has no days
  }
  return out
}

/**
 * The days in [from, to] a 'schedule' task falls on (anchor and end date
 * included), expanded once instead of once per day.
 */
export function scheduleDays(task: ScheduleTask, from: string, to: string, tz: string): Set<string> {
  const rule = repeatRule(task.recurrence)
  if (!rule) return new Set()
  const last = isDateKey(task.end_date) && task.end_date < to ? task.end_date : to
  return new Set(ruleDays(rule, anchorDay(task, tz), from, last))
}

/** The first day after `day` a 'schedule' task falls on, or null (ended, or none within four years). */
export function nextScheduleDay(task: ScheduleTask, day: string, tz: string): string | null {
  const rule = repeatRule(task.recurrence)
  if (!rule) return null
  const anchor = anchorDay(task, tz)
  const from = day < anchor ? addDays(anchor, -1) : day
  try {
    const after = floating(`${from}T00:00:00`)
    const ff = fastForwardSeries(rule, `${anchor}T00:00:00`, after)
    const last = new Date(after.getTime() + (NEXT_SEARCH_DAYS + 1) * 86_400_000)
    const [next] = ruleDates(ff.rule, floating(ff.start), new Date(after.getTime() + 1000), last, { limit: 1 })
    if (!next) return null
    const key = fromFloating(next).slice(0, 10)
    if (daysBetween(day, key) > NEXT_SEARCH_DAYS) return null
    if (isDateKey(task.end_date) && key > task.end_date) return null
    return key
  } catch {
    return null
  }
}

/** What a task does on one household day. */
export interface TaskDayInfo {
  kind: ScheduleKind
  /** Shown on the board in "Now" today (before the block filter). */
  dueToday: boolean
  /**
   * The day the occurrence on the board was due: today, or an earlier day when
   * a one-off or after-completion chore was carried over. null when not due.
   */
  dueDay: string | null
  /** The due time on dueDay as an instant, or null (no due time, or not due). */
  dueAt: Date | null
  /** The next day after today the task is due, for "All"; null when there is none or it is due every day. */
  nextDay: string | null
  /** The end date has passed (or nothing is left before it): the task never shows again. */
  ended: boolean
}

export interface TaskDayInput {
  /** The household's today, 'YYYY-MM-DD'. */
  today: string
  /** Household timezone (IANA). */
  tz: string
  /**
   * The newest 'done' instant the viewer sees: lastDoneFor of the task's
   * `lastDoneBy` (tasks.listWithCompletions), which only counts rows since
   * `schedule_from`.
   */
  lastDoneAt: string | null
}

/**
 * The last 'done' instant of a task as `viewerId` sees it, by the rules of
 * completionState (lib/tasks-segment.ts), so a shared task is done per member:
 * - no member or one member: anyone's completion counts (the newest);
 * - several members, the viewer one of them: the viewer's own;
 * - several members, the viewer not one of them (a parent, or nobody): the
 *   OLDEST of the members' newest completions, null while any member has
 *   none, so it reads done only when every member is.
 * `activeMemberIds` limits the members to the household's active ones.
 */
export function lastDoneFor(
  task: ScheduleOwners,
  lastDoneBy: LastDoneBy | null | undefined,
  viewerId: string | null | undefined,
  activeMemberIds?: readonly string[] | null,
): string | null {
  const by = lastDoneBy ?? {}
  const all = assignedIds(task, task.assigned_member_id)
  const active = activeMemberIds ? new Set(activeMemberIds) : null
  const ids = active ? all.filter((id) => active.has(id)) : all
  if (ids.length <= 1) {
    let newest: string | null = null
    for (const at of Object.values(by)) if (newest === null || at > newest) newest = at
    return newest
  }
  if (viewerId && ids.includes(viewerId)) return by[viewerId] ?? null
  let oldest: string | null = null
  for (const id of ids) {
    const at = by[id]
    if (at === undefined) return null
    if (oldest === null || at < oldest) oldest = at
  }
  return oldest
}

function dueAtOf(task: ScheduleTask, day: string | null, tz: string): Date | null {
  if (!day || typeof task.due_time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(task.due_time)) return null
  try {
    return parseWallClock(`${day}T${task.due_time}:00`, usableZone(new Date(), tz))
  } catch {
    return null
  }
}

/** The day an after-completion task is due next: last done + N days, or its anchor; never before due_date. */
export function completionNextDay(task: ScheduleTask, lastDoneAt: string | null, tz: string): string {
  const n = Math.max(1, Math.trunc(task.repeat_every_days ?? 1))
  const lastDone = dayOfInstant(lastDoneAt, tz)
  let next = lastDone ? addDays(lastDone, n) : anchorDay(task, tz)
  if (isDateKey(task.due_date) && task.due_date > next) next = task.due_date
  return next
}

/** When `task` is due, as seen on the household day `input.today`. */
export function taskDay(task: ScheduleTask, input: TaskDayInput): TaskDayInfo {
  const { today, tz } = input
  const kind = scheduleKind(task)
  const end = isDateKey(task.end_date) ? task.end_date : null
  const none = (nextDay: string | null, ended: boolean): TaskDayInfo => ({ kind, dueToday: false, dueDay: null, dueAt: null, nextDay, ended })
  const due = (dueDay: string, nextDay: string | null): TaskDayInfo => ({
    kind,
    dueToday: true,
    dueDay,
    dueAt: dueAtOf(task, dueDay, tz),
    nextDay,
    ended: false,
  })
  if (end && today > end) return none(null, true)
  const lastDone = dayOfInstant(input.lastDoneAt, tz)

  switch (kind) {
    case 'legacy':
      return due(today, null)
    case 'once': {
      const day = task.due_date as string
      if (lastDone !== null && lastDone < today) return none(null, true)
      if (today < day) return none(day, false)
      // Done today: still shown (as done); otherwise carried over from its day.
      return due(lastDone === today ? today : day, null)
    }
    case 'schedule': {
      const next = nextScheduleDay(task, today, tz)
      if (scheduleOccursOn(task, today, tz)) return due(today, next)
      return none(next, next === null && today >= anchorDay(task, tz))
    }
    case 'completion': {
      const next = completionNextDay(task, input.lastDoneAt, tz)
      if (lastDone === today) return due(today, end && next > end ? null : next)
      if (end && next > end) return none(null, true)
      if (today < next) return none(next, false)
      return due(next, null)
    }
  }
}

/**
 * Whether the occurrence on the board is overdue at `now`: it is not handled
 * (by the viewer, see completionState) and either it was due on an earlier
 * day and carried over, or it is due today and its due time has passed.
 */
export function isOverdue(info: TaskDayInfo, handled: boolean, today: string, now: Date): boolean {
  if (handled || !info.dueToday || !info.dueDay) return false
  if (info.dueDay < today) return true
  return !!info.dueAt && now.getTime() >= info.dueAt.getTime()
}

// ---------------------------------------------------------------------------
// Streaks
// ---------------------------------------------------------------------------

/** How far back streaks look, in household days (useTasksQuery loads this much history). */
export const STREAK_LOOKBACK_DAYS = 60

export interface Streak {
  /** Consecutive occurrences done, newest first. */
  count: number
  /** The streak reaches back past the lookback: show it as "60+". */
  capped: boolean
}

/** Whether a task has streaks: a schedule repeat, or a dateless daily task. */
export function hasStreak(task: ScheduleTask): boolean {
  const kind = scheduleKind(task)
  if (kind === 'schedule') return true
  return kind === 'legacy' && task.recurrence?.trim() === 'daily'
}

/**
 * The task's streak on `today` (spec section 4, Streaks). `subject` is the
 * member whose rows count (a shared task's viewer), or null for anyone.
 * Occurrence days are walked back from today: a 'done' day adds one, a day
 * with only a skip is passed over (it neither adds nor breaks), a day with
 * neither ends the streak. Today counts only once it is handled. null for a
 * task without streaks.
 */
export function taskStreak(
  task: ScheduleTask,
  completions: readonly ScheduleCompletion[],
  subject: string | null,
  today: string,
  tz: string,
  lookbackDays: number = STREAK_LOOKBACK_DAYS,
): Streak | null {
  if (!hasStreak(task)) return null
  const kind = scheduleKind(task)
  const byDay = new Map<string, 'done' | 'skipped'>()
  const index = dayIndex(tz, today, lookbackDays)
  for (const c of completions) {
    if (subject !== null && c.member_id !== subject) continue
    const day = dayIn(index, c.completed_at, tz)
    if (!day) continue
    if ((c.status ?? 'done') === 'done') byDay.set(day, 'done')
    else if (!byDay.has(day)) byDay.set(day, 'skipped')
  }
  const anchor = kind === 'schedule' ? anchorDay(task, tz) : null
  // The occurrence days of the whole lookback, expanded once.
  const occurrences = kind === 'schedule' ? scheduleDays(task, addDays(today, -lookbackDays), today, tz) : null
  let count = 0
  for (let i = 0; i <= lookbackDays; i++) {
    const day = addDays(today, -i)
    if (anchor !== null && day < anchor) return { count, capped: false }
    if (occurrences && !occurrences.has(day)) continue
    const state = byDay.get(day)
    if (state === 'done') count++
    else if (state === 'skipped') continue
    else if (i === 0) continue // today, not handled yet: pending, not broken
    else return { count, capped: false }
  }
  return { count, capped: true }
}

/** "5 in a row", "60+ in a row"; null below two (nothing worth showing). */
export function streakLabel(streak: Streak | null): string | null {
  if (!streak || streak.count < 2) return null
  return `${streak.count}${streak.capped ? '+' : ''} in a row`
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

/** 'YYYY-MM-DD' as "Dec 20" this year, "Dec 20, 2027" otherwise. */
export function shortDate(day: string, today: string): string {
  const full = formatRepeatDate(day)
  return day.slice(0, 4) === today.slice(0, 4) ? full.replace(/, \d{4}$/, '') : full
}

/**
 * The card's due line, or null: "Due 3:00 PM" (today with a time), "Due
 * today", "Overdue since Dec 16", "Next: Dec 22", or, for "All", "Done" (a
 * one-off chore that was done) or "Ended" (past the end date).
 * `formatHHmm` is the household's time formatter (hooks/useTimeFormat).
 */
export function dueLabel(
  task: ScheduleTask,
  info: TaskDayInfo,
  today: string,
  formatHHmm: (hhmm: string) => string,
  /** The board's overdue flag (isOverdue): "Overdue since 3:00 PM" instead of "Due 3:00 PM". */
  overdue = false,
): string | null {
  if (info.ended) return info.kind === 'once' ? 'Done' : 'Ended'
  if (!info.dueToday) return info.nextDay ? `Next: ${shortDate(info.nextDay, today)}` : null
  const time = typeof task.due_time === 'string' && info.dueAt ? formatHHmm(task.due_time) : null
  if (info.dueDay && info.dueDay < today) return `Overdue since ${shortDate(info.dueDay, today)}`
  if (time) return overdue ? `Overdue since ${time}` : `Due ${time}`
  if (overdue) return 'Overdue'
  return info.kind === 'once' ? 'Due today' : null
}

/** "Every 3 days after done", "Daily", "Every week on Mon, Wed", "Does not repeat"; ", until Dec 20, 2026" with an end date. */
export function describeTaskRepeat(task: ScheduleTask): string {
  const kind = scheduleKind(task)
  let text: string
  if (kind === 'completion') {
    const n = Math.max(1, Math.trunc(task.repeat_every_days ?? 1))
    text = n === 1 ? 'Every day after done' : `Every ${n} days after done`
  } else {
    const r = task.recurrence?.trim()
    if (!repeatRule(r)) text = 'Does not repeat'
    else if (r && PRESETS[r]) text = r.charAt(0).toUpperCase() + r.slice(1)
    else {
      const parsed = parseRepeat(r)
      text = parsed.kind === 'preset' ? parsed.freq.charAt(0) + parsed.freq.slice(1).toLowerCase() : parsed.kind === 'custom' ? describeCustomRepeat(parsed.custom) : 'Custom repeat'
    }
  }
  if (isDateKey(task.end_date) && (kind === 'schedule' || kind === 'completion' || kind === 'legacy') && text !== 'Does not repeat') {
    text += `, until ${formatRepeatDate(task.end_date)}`
  }
  return text
}
