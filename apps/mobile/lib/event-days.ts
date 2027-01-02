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
 * Days are 'YYYY-MM-DD' strings and are compared as such. No clock change can move them, in either zone, and neither
 * can a device that changes its zone while the app is open.
 */
import { householdDateKey } from './dates'
import { isWallClock } from './wallclock'

/** The first and the last day of an event, 'YYYY-MM-DD', both included. */
export interface EventDays {
  first: string
  last: string
}

const dayOf = (time: string, householdTimezone?: string): string =>
  isWallClock(time) ? time.slice(0, 10) : householdDateKey(new Date(time), householdTimezone)

/**
 * The days `event` covers; null when its start cannot be read. An end that is missing, unreadable or before the start
 * leaves the start day. An end at midnight counts the day that begins then.
 */
export function eventDays(event: { start_time: string; end_time?: string }, householdTimezone?: string): EventDays | null {
  const first = dayOf(event.start_time, householdTimezone)
  if (!first) return null
  const last = event.end_time ? dayOf(event.end_time, householdTimezone) : ''
  return { first, last: last > first ? last : first }
}

/** Whether `day` ('YYYY-MM-DD') is one of `days`. */
export const isOnDay = ({ first, last }: EventDays, day: string): boolean => first <= day && day <= last
