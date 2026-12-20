/**
 * One EventKit event as an ExternalEvent (R4). Pure; no native call.
 *
 * Timed events keep their instants. All-day events are put on whole calendar
 * days in the device's own zone, from 00:00:00 of the first day to 23:59:59 of
 * the last day, which is how OpenSlate stores its own all-day events
 * (EventForm). EventKit reports an all-day end either as the end of the last
 * day or as the midnight after it; the second is moved back so the event does
 * not spill onto the next day.
 */
import type { Event as NativeEvent } from 'expo-calendar'
import type { ExternalEvent } from '../types'
import type { DeviceCalendar } from './calendars'

const toDate = (value: unknown): Date | null => {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

const isMidnight = (d: Date) => d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0 && d.getMilliseconds() === 0
const textOrNull = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null)

/** An invitation another person organizes: EventKit reports the organizer, and it is not this user. */
const organizedBySomeoneElse = (raw: NativeEvent): boolean => raw.organizer?.isCurrentUser === false

export const DEVICE_SOURCE_KIND = 'device' as const

export function mapDeviceEvent(
  raw: NativeEvent,
  calendar: DeviceCalendar,
  memberIds: readonly string[]
): ExternalEvent | null {
  // iOS reports 'cancelled' (expo-calendar's EnumConversions); 'canceled' is accepted too.
  const status = String(raw.status)
  if (status === 'cancelled' || status === 'canceled') return null
  const s = toDate(raw.startDate)
  if (!s || typeof raw.id !== 'string') return null
  const e = toDate(raw.endDate) ?? s

  let start = s
  let end = e.getTime() < s.getTime() ? s : e
  if (raw.allDay) {
    start = new Date(s.getFullYear(), s.getMonth(), s.getDate())
    let last = new Date(end.getFullYear(), end.getMonth(), end.getDate())
    if (end.getTime() > s.getTime() && isMidnight(end)) last = new Date(last.getFullYear(), last.getMonth(), last.getDate() - 1)
    if (last.getTime() < start.getTime()) last = start
    end = new Date(last.getFullYear(), last.getMonth(), last.getDate(), 23, 59, 59)
  }

  return {
    key: `${DEVICE_SOURCE_KIND}:${calendar.id}:${raw.id}:${start.toISOString()}`,
    sourceKind: DEVICE_SOURCE_KIND,
    sourceId: calendar.id,
    sourceName: calendar.title,
    eventId: raw.id,
    title: textOrNull(raw.title)?.trim() ?? 'Untitled event',
    start,
    end,
    allDay: raw.allDay === true,
    location: textOrNull(raw.location),
    notes: textOrNull(raw.notes),
    color: calendar.color,
    memberIds: [...memberIds],
    readOnly: !calendar.allowsModifications || organizedBySomeoneElse(raw),
  }
}
