/**
 * The event form's start and end while the person taps: every picker is a pure step from one `EventWhen` to the next.
 * Dates are 'YYYY-MM-DD' and times 'HH:MM' wall-clock strings, and days are counted on the calendar, so a clock change
 * cannot add or lose one.
 *
 * | Tap | The event before it | End date after | End time after |
 * |---|---|---|---|
 * | Start date | any | moved by as many days as the start (#488) | kept |
 * | End date | any | the day picked, which is the person's from now on | kept |
 * | End time | ends on the start day | the next day if the time is not after the start time | picked |
 * | End time | ran over midnight | the start day if the time is after the start time (#488) | picked |
 * | End time | ends on a later day for any other reason | kept | picked |
 * | Start time | ran over midnight | the length is kept: the start day or the next | start + length |
 * | Start time | ends on the start day | the next day if the length runs past midnight | start + length, or 1 hour |
 * | Start time | ends on a later day for any other reason | kept | start + length if it stays within the day and the |
 * | | | | end time was after the start time or 00:00, else kept |
 * | Duration | any | the start day, or the next if it runs past midnight | start + duration |
 * | All Day | new event that ran over midnight | on: the start day; off: the next day | kept |
 * | All Day | any other | kept | kept |
 *
 * "Ran over midnight": the end is on the day after the start, at a time not after the start time, and only because the
 * hours run past midnight. It was not picked as a date, and the event did not open more than 24 hours long.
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
  /**
   * The event opened more than 24 hours long by less than rounding to five minutes shows: an end time never brings
   * that end back.
   */
  overADay: boolean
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

/** Calendar days from `from` to `to`, counted in UTC, which has no clock changes. */
function daysBetween(from: string, to: string): number {
  const utc = (key: string) => {
    const [y, m, d] = key.split('-').map(Number)
    return Date.UTC(y, m - 1, d)
  }
  return Math.round((utc(to) - utc(from)) / 86_400_000)
}

/**
 * The form as it opens. `stored` is the event's times before the form rounds them, when there is an event: the only
 * way to tell that one of just over 24 hours is not an overnight one.
 */
export function initialWhen(
  opened: Omit<EventWhen, 'ranOver' | 'overADay'>,
  stored?: { startTime: string; endTime: string }
): EventWhen {
  const { startDate, startTime, endDate, endTime, allDay } = opened
  const ranOver = !allDay && endDate === addDays(startDate, 1) && endTime <= startTime
  return { ...opened, ranOver, overADay: ranOver && !!stored && stored.endTime > stored.startTime }
}

/** The end date moves as many days as the start date, so the event stays as many days long. */
export function pickStartDate(when: EventWhen, date: string): EventWhen {
  if (date === when.startDate) return when
  return { ...when, startDate: date, endDate: addDays(when.endDate, daysBetween(when.startDate, date)) }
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
  return { ...when, endDate: date, ranOver: false, overADay: false }
}

export function pickEndTime(when: EventWhen, time: string): EventWhen {
  const { startDate, startTime, endDate, endTime, ranOver, overADay } = when
  const next = { ...when, endTime: time }
  if (endDate === startDate) {
    // At or before the start on the same day means overnight: the end date rolls forward rather than leaving a range
    // that ends before it begins.
    next.ranOver = time <= startTime
    if (time <= startTime) next.endDate = addDays(startDate, 1)
  } else if (ranOver && !overADay && endDate === addDays(startDate, 1) && endTime <= startTime && time > startTime) {
    // An event that ran over midnight, now ending later than it starts: the same day, not a day and more.
    next.endDate = startDate
  }
  return next
}

/** A duration chip sets the end, date and all. */
export function pickDuration(when: EventWhen, minutes: number): EventWhen {
  const result = addMinutesToTime(when.startTime, minutes)
  const endDate = result.crossesMidnight ? addDays(when.startDate, 1) : when.startDate
  return { ...when, endTime: result.time, endDate, ranOver: result.crossesMidnight, overADay: false }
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
