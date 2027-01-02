/**
 * The rows of the calendar's schedule: an event is listed on each of its days (lib/event-days.ts), and the row says
 * which of them it is and when the event begins or ends that day. Pure.
 */
import { coversDay, dayNumber, eventDays, isOnDay, type DatedEvent } from './event-days'
import { byStart, type AgendaEvent } from './today/agenda'
import { dayOfText } from './today/words'

export interface ScheduleRow<E> {
  /** One event has a row on each of its days, so the day is part of it. */
  key: string
  /** The day it is listed on, 'YYYY-MM-DD'. */
  day: string
  /** Null in the one row of a day without events. */
  event: E | null
}

/** By time, whatever calendar they come from: the order of the Today screen (lib/today/agenda.ts). */
const byTime = <E extends AgendaEvent>(events: readonly E[]): E[] =>
  events
    .map((event) => ({ event, start: event.start_time, end: event.end_time ?? event.start_time }))
    .sort(byStart)
    .map(({ event }) => event)

/** The rows of `day` for `events`, which are in the order of their times: what takes all of the day comes first. */
function rowsOf<E extends AgendaEvent>(day: string, events: readonly E[]): ScheduleRow<E>[] {
  if (events.length === 0) return [{ key: `${day}|`, day, event: null }]
  const whole = events.filter((event) => coversDay(event, day))
  const others = events.filter((event) => !coversDay(event, day))
  return [...whole, ...others].map((event) => ({ key: `${day}|${event.id}`, day, event }))
}

/** The rows of `day`, which has `events`: those that take all of it, then the others by time. */
export const dayRows = <E extends AgendaEvent>(day: string, events: readonly E[]): ScheduleRow<E>[] => rowsOf(day, byTime(events))

/** The rows of each of `days`, which follow each other without a gap; within a day as in `dayRows`. */
export function scheduleRows<E extends AgendaEvent>(
  events: readonly E[],
  days: readonly string[],
  householdTimezone?: string
): ScheduleRow<E>[][] {
  const listed: E[][] = days.map(() => [])
  const place = new Map(days.map((day, i) => [day, i]))
  for (const event of byTime(events)) {
    const on = eventDays(event, householdTimezone)
    if (!on) continue
    // An event that began before the first day shown is listed from there on.
    const from = place.get(on.first) ?? (on.first < days[0] ? 0 : days.length)
    for (let i = from; i < days.length && isOnDay(on, days[i]); i++) listed[i].push(event)
  }
  return days.map((day, i) => rowsOf(day, listed[i]))
}

/** How the times of a row are written (useTimeFormat). */
export interface RowFormat {
  formatHHmm: (value: string) => string
  formatTimeRange: (start: Date, end: Date | null) => string
}

/**
 * The times of an event as its row on `day` says them: "4:00 PM - 5:30 PM", and for an event of several days "From
 * 6:00 PM, day 1 of 3", "All day, day 2 of 3", "Until 11:00 AM, day 3 of 3". An event over one night keeps both times
 * on the evening it starts.
 */
export function rowTimes(event: DatedEvent, day: string, format: RowFormat, householdTimezone?: string): string {
  const range = () => format.formatTimeRange(new Date(event.start_time), event.end_time ? new Date(event.end_time) : null)
  const days = eventDays(event, householdTimezone)
  if (!days || !event.end_time || days.first === days.last) return event.all_day ? 'All day' : range()

  const [from, until] = [event.start_time.slice(11, 16), event.end_time.slice(11, 16)]
  const count = dayNumber(days, days.last)
  const overnight = count === 2 && until < from
  const times = coversDay(event, day)
    ? 'All day'
    : day === days.last
      ? `Until ${format.formatHHmm(until)}`
      : overnight
        ? range()
        : `From ${format.formatHHmm(from)}`
  return `${times}, ${dayOfText(dayNumber(days, day), count)}`
}
