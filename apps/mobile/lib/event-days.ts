/**
 * Which days an event is on. THE RULE for everything that puts an event on a calendar day (#616):
 *
 * An event reaches a view as wall-clock strings that are already the household's ('YYYY-MM-DDTHH:mm:ss', see
 * lib/wallclock.ts), and its days are the dates written in them. Such a string is not an instant: read with
 * `new Date()` it is one of the device's zone, and converting that to the household's zone moves the event by the
 * difference between the two zones.
 *
 * Where the strings come from:
 *   - OpenSlate's own events are stored like that (the events table checks the shape), all-day ones from 00:00:00 to
 *     23:59:59. Household sync carries the strings as they are, so another device's events are the same.
 *   - The occurrences of a repeating event are expanded on the wall clock (lib/recurrence.ts).
 *   - Device calendars, subscribed calendars and repeating meals are instants. They are converted once, where they
 *     join the list (wallClockFields in lib/external-calendar/to-calendar-event.ts): a timed event in the household's
 *     zone; an all-day event in the device's, whose midnights its provider put it on, so that it keeps its dates.
 *
 * Only a string that says it is an instant (with a 'Z' or an offset) is placed by the household's zone here.
 *
 * Days are 'YYYY-MM-DD' strings and are compared as such, so neither a clock change nor the device's zone plays a part
 * in comparing them. What this file does not promise: the strings of an all-day event from a device calendar or a
 * subscription, and of a repeating meal, are written again when the list is read, in the zones of that moment; and a
 * view that holds a day as a Date has to make it again when the device's zone changes (hooks/useDeviceTimeZone.ts).
 */
import { householdDateKey } from './dates'
import { isWallClock } from './wallclock'

/** The first and the last day of an event, 'YYYY-MM-DD', both included. */
export interface EventDays {
  first: string
  last: string
}

/** What the days of an event are read from. */
export interface DatedEvent {
  start_time: string
  end_time?: string | null
  all_day?: boolean | null
}

const DAY_MS = 86_400_000

/** The day `n` days after `key`, by the calendar: a day of 23 or 25 hours counts as one. */
export function addDaysTo(key: string, n: number): string {
  return new Date(Date.parse(`${key}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)
}

const dayOf = (time: string, householdTimezone?: string): string =>
  isWallClock(time) ? time.slice(0, 10) : householdDateKey(new Date(time), householdTimezone)

/** The day of the last moment before `end`: an end at midnight belongs to the day that ends then. */
const dayBefore = (end: string, householdTimezone?: string): string => {
  if (!isWallClock(end)) return householdDateKey(new Date(Date.parse(end) - 1), householdTimezone)
  const day = end.slice(0, 10)
  return end.endsWith('T00:00:00') ? addDaysTo(day, -1) : day
}

/**
 * The days `event` covers; null when its start cannot be read. An end that is missing, unreadable or before the start
 * leaves the start day. A timed event that ends at midnight does not touch the day that begins then: 23:00 to 00:00 is
 * on one day (#622). The end of an all-day event names its last day whatever the time in it: every source writes
 * 23:59:59 of that day, and moves an end given as the next midnight before it gets here.
 */
export function eventDays(event: DatedEvent, householdTimezone?: string): EventDays | null {
  const first = dayOf(event.start_time, householdTimezone)
  if (!first) return null
  const last = event.end_time ? (event.all_day ? dayOf : dayBefore)(event.end_time, householdTimezone) : ''
  return { first, last: last > first ? last : first }
}

/** Whether `day` ('YYYY-MM-DD') is one of `days`. */
export const isOnDay = ({ first, last }: EventDays, day: string): boolean => first <= day && day <= last

/** Which of the event's days `day` is, from 1: for `days.last` that is how many there are. */
export const dayNumber = (days: EventDays, day: string): number =>
  (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${days.first}T00:00:00Z`)) / DAY_MS + 1

/**
 * Whether an event that is on `day` leaves nothing of it free: an all-day one, or one from midnight to 23:59 or later.
 * The times are the household's wall clock.
 */
export const coversDay = ({ start_time, end_time, all_day }: DatedEvent, day: string): boolean =>
  !!all_day || (start_time <= `${day}T00:00:00` && !!end_time && end_time >= `${day}T23:59:00`)
