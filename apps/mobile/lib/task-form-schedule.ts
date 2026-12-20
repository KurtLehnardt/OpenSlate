/**
 * The task form's type, block, date, time and repeat fields (issues #245,
 * #246), as plain state, and the columns they save. Pure logic, no
 * react-native import, so it stays unit-testable under plain node.
 *
 * Routines repeat daily or on chosen weekdays and have a block; they have no
 * due time. Chores have an optional date and time and repeat never, daily,
 * weekly, monthly, on chosen weekdays, or N days after they are done, with an
 * optional end date. Weekday repeats are stored as an RRULE line built by
 * lib/event-repeat.ts (the event form's builder), so tasks and events read
 * repeats the same way.
 *
 * A task without a date keeps the pre-v9 board behaviour (shown every day).
 * Picking a weekly or monthly repeat for a task that has no date anchors it
 * on today, so "Weekly" means this weekday from now on; a task whose repeat
 * is not touched keeps its stored date (or none), so editing an old task's
 * title never changes when it shows.
 */
import type { RepeatMode, TaskScheduleFields, TimeBlock } from './db/rows'
import { isDateKey } from './pantry-key'
import { WEEKDAY_CODES, buildCustomRule, parseRepeat, repeatNote, weekdayOf, type WeekdayCode } from './event-repeat'
import { parseHHmm } from './screensaver/sleep-window'

export type TaskType = 'chore' | 'routine'

export type RepeatChoice = 'none' | 'daily' | 'weekly' | 'monthly' | 'weekdays' | 'after' | 'keep'

export const CHORE_REPEATS: readonly { value: Exclude<RepeatChoice, 'keep'>; label: string }[] = [
  { value: 'none', label: 'Never' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'weekdays', label: 'On days' },
  { value: 'after', label: 'After done' },
]

export const ROUTINE_REPEATS: readonly { value: 'daily' | 'weekdays'; label: string }[] = [
  { value: 'daily', label: 'Every day' },
  { value: 'weekdays', label: 'On days' },
]

export const SCHOOL_DAYS: readonly WeekdayCode[] = ['MO', 'TU', 'WE', 'TH', 'FR']
export const MIN_EVERY_DAYS = 1
export const MAX_EVERY_DAYS = 365
export const DEFAULT_EVERY_DAYS = 3

export interface ScheduleForm {
  type: TaskType
  block: TimeBlock
  /** 'YYYY-MM-DD', or '' for no date. */
  dueDate: string
  /** 'HH:mm', or '' for no time. Chores only. */
  dueTime: string
  repeat: RepeatChoice
  /** For 'weekdays'. */
  weekdays: WeekdayCode[]
  /** For 'after': every N days after it was done. */
  everyDays: number
  /** 'YYYY-MM-DD', or '' for none. Repeating tasks only. */
  endDate: string
}

export const DEFAULT_SCHEDULE_FORM: Readonly<ScheduleForm> = Object.freeze({
  type: 'chore',
  block: 'morning',
  dueDate: '',
  dueTime: '',
  repeat: 'none',
  weekdays: [...SCHOOL_DAYS],
  everyDays: DEFAULT_EVERY_DAYS,
  endDate: '',
})

export type StoredSchedule = Pick<TaskScheduleFields, 'time_block' | 'due_date' | 'due_time' | 'end_date' | 'repeat_mode' | 'repeat_every_days'> & {
  recurrence: string | null
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.trunc(Number.isFinite(n) ? n : min)))

/** The weekday choice of a stored rule ("every week on these days"), or null when it is another rule. */
function weekdaysOf(recurrence: string | null): WeekdayCode[] | null {
  const parsed = parseRepeat(recurrence)
  if (parsed.kind !== 'custom') return null
  const c = parsed.custom
  if (c.freq !== 'WEEKLY' || c.interval !== 1 || c.byDay.length === 0 || c.end.kind !== 'never') return null
  return c.byDay
}

/** The form state for a stored task (or the defaults for a new one). */
export function scheduleFormFrom(task: Partial<StoredSchedule> | null | undefined): ScheduleForm {
  if (!task) return { ...DEFAULT_SCHEDULE_FORM, weekdays: [...DEFAULT_SCHEDULE_FORM.weekdays] }
  const recurrence = task.recurrence?.trim() || null
  const days = weekdaysOf(recurrence)
  let repeat: RepeatChoice
  if (task.repeat_mode === 'completion') repeat = 'after'
  else if (!recurrence || recurrence === 'none') repeat = 'none'
  else if (recurrence === 'daily' || recurrence === 'weekly' || recurrence === 'monthly') repeat = recurrence
  else if (days) repeat = 'weekdays'
  else {
    const p = parseRepeat(recurrence)
    repeat = p.kind === 'preset' && p.freq !== 'YEARLY' ? (p.freq.toLowerCase() as 'daily' | 'weekly' | 'monthly') : 'keep'
  }
  const type: TaskType = task.time_block ? 'routine' : 'chore'
  return {
    type,
    block: task.time_block ?? 'morning',
    dueDate: task.due_date ?? '',
    dueTime: type === 'routine' ? '' : (task.due_time ?? ''),
    repeat: type === 'routine' && repeat !== 'weekdays' ? 'daily' : repeat,
    weekdays: days ?? [...SCHOOL_DAYS],
    everyDays: task.repeat_every_days ?? DEFAULT_EVERY_DAYS,
    endDate: task.end_date ?? '',
  }
}

/** The repeat choices offered for a type (a routine always repeats). */
export function repeatChoicesFor(form: Pick<ScheduleForm, 'type' | 'repeat'>): readonly { value: RepeatChoice; label: string }[] {
  const base: readonly { value: RepeatChoice; label: string }[] = form.type === 'routine' ? ROUTINE_REPEATS : CHORE_REPEATS
  return form.repeat === 'keep' ? [...base, { value: 'keep', label: 'Custom' }] : base
}

/** Switching type keeps what still applies: a routine has no due time and repeats daily or on days. */
export function withType(form: ScheduleForm, type: TaskType): ScheduleForm {
  if (type === form.type) return form
  if (type === 'routine') {
    return { ...form, type, dueTime: '', repeat: form.repeat === 'weekdays' ? 'weekdays' : 'daily' }
  }
  return { ...form, type }
}

/** Add or remove a weekday (Sunday-first order). */
export function toggleWeekday(days: readonly WeekdayCode[], code: WeekdayCode): WeekdayCode[] {
  const next = days.includes(code) ? days.filter((d) => d !== code) : [...days, code]
  return WEEKDAY_CODES.filter((c) => next.includes(c))
}

const isRepeating = (form: ScheduleForm) => form.repeat !== 'none'

/** Why the schedule cannot be saved, or null. `today` is the household's today (the start of a repeat without a date). */
export function scheduleProblem(form: ScheduleForm, today?: string): string | null {
  if (form.dueDate && !isDateKey(form.dueDate)) return 'Pick a valid date.'
  if (form.type === 'chore' && form.dueTime && parseHHmm(form.dueTime) === null) return 'Pick a valid time.'
  if (form.repeat === 'weekdays' && form.weekdays.length === 0) return 'Pick at least one day.'
  if (form.repeat === 'after' && (form.everyDays < MIN_EVERY_DAYS || form.everyDays > MAX_EVERY_DAYS)) {
    return `Repeat after ${MIN_EVERY_DAYS} to ${MAX_EVERY_DAYS} days.`
  }
  if (isRepeating(form) && form.endDate) {
    if (!isDateKey(form.endDate)) return 'Pick a valid end date.'
    // A repeat without a date starts today (scheduleFields), so it cannot end before today either.
    const start = form.dueDate || today
    if (start && form.endDate < start) return 'The repeat cannot end before it starts.'
  }
  return null
}

/** A note for repeats that skip some periods (a monthly repeat on the 31st), or null. */
export function scheduleNote(form: ScheduleForm, today: string): string | null {
  if (form.repeat !== 'monthly') return null
  return repeatNote({ freq: 'MONTHLY', interval: 1, byDay: [], end: { kind: 'never' } }, form.dueDate || today)
}

/** The weekday a weekly repeat falls on, for the form ("Every week on Monday"). */
export function weeklyOn(form: ScheduleForm, today: string): WeekdayCode {
  return weekdayOf(form.dueDate || today)
}

/**
 * The columns to save. `stored` is the task being edited (null for a new
 * task); `today` is the household's today. A schedule repeat that is new or
 * changed and has no date is anchored on today; the stored text of a rule the
 * form cannot show ('keep') is saved unchanged. Call scheduleProblem first.
 */
export function scheduleFields(form: ScheduleForm, stored: StoredSchedule | null, today: string): StoredSchedule {
  const routine = form.type === 'routine'
  const repeat: RepeatChoice = routine && form.repeat !== 'weekdays' ? 'daily' : form.repeat
  let recurrence: string | null
  let repeatMode: RepeatMode = 'schedule'
  let everyDays: number | null = null
  switch (repeat) {
    case 'none':
      recurrence = null
      break
    case 'daily':
    case 'weekly':
    case 'monthly':
      recurrence = repeat
      break
    case 'weekdays':
      recurrence = buildCustomRule({ freq: 'WEEKLY', interval: 1, byDay: [...form.weekdays], end: { kind: 'never' } })
      // Keep the stored spelling when it says the same (no needless rewrite).
      if (stored && weekdaysOf(stored.recurrence)?.join() === form.weekdays.join()) recurrence = stored.recurrence
      break
    case 'after':
      recurrence = null
      repeatMode = 'completion'
      everyDays = clamp(form.everyDays, MIN_EVERY_DAYS, MAX_EVERY_DAYS)
      break
    case 'keep':
      recurrence = stored?.recurrence ?? null
      break
  }
  const repeatChanged = !stored || (stored.recurrence ?? null) !== recurrence || stored.repeat_mode !== repeatMode
  let dueDate = form.dueDate || null
  // A new or changed schedule repeat needs a first day; without one a preset
  // would mean "every day" (the pre-v9 rule).
  if (!dueDate && repeatChanged && repeatMode === 'schedule' && recurrence !== null && (recurrence === 'weekly' || recurrence === 'monthly')) {
    dueDate = today
  }
  // An after-done repeat with no date would anchor on the day the task was
  // created (months ago for an old task) and read "Overdue since" at once.
  if (!dueDate && repeatChanged && repeatMode === 'completion') dueDate = today
  const repeating = repeat !== 'none'
  return {
    time_block: routine ? form.block : null,
    due_date: dueDate,
    due_time: routine ? null : form.dueTime || null,
    end_date: repeating && form.endDate ? form.endDate : null,
    repeat_mode: repeatMode,
    repeat_every_days: everyDays,
    recurrence,
  }
}
