/**
 * The event form's start and end while the person taps: every picker is a pure step from one `EventWhen` to the next.
 * Dates are 'YYYY-MM-DD' and times 'HH:MM' wall-clock strings, and days are counted on the calendar, so a clock change
 * cannot add or lose one.
 */
import { addMinutesToTime, formatDateForInput } from '@skylite/shared'

export interface EventWhen {
  startDate: string
  startTime: string
  endDate: string
  endTime: string
  allDay: boolean
  /**
   * The end is on the next day because the hours run past midnight, not because a date was put there: the form rolled
   * it, or a timed event opened that way. Only then do the start time, the end time and All Day move the end date.
   */
  ranOver: boolean
}

/** The 'YYYY-MM-DD' `days` after `key` (negative goes back). */
export function addDays(key: string, days: number): string {
  // Noon: no clock change happens there.
  const date = new Date(`${key}T12:00:00`)
  date.setDate(date.getDate() + days)
  return formatDateForInput(date)
}

/** 'HH:MM' as minutes after midnight. */
function minutesOfDay(time: string): number {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

/** The form as it opens. */
export function initialWhen(opened: Omit<EventWhen, 'ranOver'>): EventWhen {
  const { startDate, startTime, endDate, endTime, allDay } = opened
  return { ...opened, ranOver: !allDay && endDate === addDays(startDate, 1) && endTime <= startTime }
}

export function pickStartDate(when: EventWhen, date: string): EventWhen {
  // Days picked for an all-day event are the person's own.
  const ranOver = when.allDay && date !== when.startDate ? false : when.ranOver
  return { ...when, startDate: date, ranOver }
}

export function pickStartTime(when: EventWhen, time: string): EventWhen {
  const { startDate, startTime, endDate, endTime, ranOver } = when
  const next = { ...when, startTime: time }
  // The same duration. An event running over midnight counts its length from there.
  const overnight = ranOver && endDate === addDays(startDate, 1) && endTime <= startTime
  const gap = minutesOfDay(endTime) - minutesOfDay(startTime)
  const duration = overnight ? gap + 24 * 60 : gap
  const result = addMinutesToTime(time, duration > 0 ? duration : 60)
  if (endDate > startDate && !overnight) {
    // An end on a later day stays on it, and its time follows the start only while that stays within the day.
    // An earlier time of day there is kept, except 00:00: an all-day event's times, once All Day is off.
    if ((gap > 0 || endTime === '00:00') && !result.crossesMidnight) next.endTime = result.time
    return next
  }
  next.endTime = result.time
  next.ranOver = result.crossesMidnight
  if (result.crossesMidnight) next.endDate = addDays(startDate, 1)
  else if (overnight) next.endDate = startDate
  return next
}

/** An end date the person picked stays theirs. */
export function pickEndDate(when: EventWhen, date: string): EventWhen {
  return { ...when, endDate: date, ranOver: false }
}

export function pickEndTime(when: EventWhen, time: string, isEditing: boolean): EventWhen {
  const { startDate, startTime, endDate, endTime, ranOver } = when
  const next = { ...when, endTime: time }
  if (endDate === startDate) {
    // At or before the start on the same day means overnight: the end date rolls forward rather than leaving a range
    // that ends before it begins.
    next.ranOver = time <= startTime
    if (time <= startTime) next.endDate = addDays(startDate, 1)
  } else if (!isEditing && ranOver && endDate === addDays(startDate, 1) && endTime <= startTime && time > startTime) {
    // A new event that ran over midnight, now ending later than it starts: the same day, not a day and more.
    next.endDate = startDate
  }
  return next
}

/** A duration chip sets the end, date and all. */
export function pickDuration(when: EventWhen, minutes: number): EventWhen {
  const result = addMinutesToTime(when.startTime, minutes)
  const endDate = result.crossesMidnight ? addDays(when.startDate, 1) : when.startDate
  return { ...when, endTime: result.time, endDate, ranOver: result.crossesMidnight }
}

export function pickAllDay(when: EventWhen, on: boolean, isEditing: boolean): EventWhen {
  const { startDate, startTime, endDate, endTime, ranOver } = when
  const next = { ...when, allDay: on }
  // A new event running over midnight is one day as an all-day event, and runs over midnight again without it.
  if (isEditing || !ranOver || endTime > startTime) return next
  if (on && endDate === addDays(startDate, 1)) next.endDate = startDate
  else if (!on && endDate === startDate) next.endDate = addDays(startDate, 1)
  return next
}
