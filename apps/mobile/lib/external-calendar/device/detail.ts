/**
 * The detail of one device event occurrence (R6.1, R6.2, R6.5, R6.6), in the
 * shape the shared event detail screen and event form already read, so one
 * screen serves both kinds of event.
 */
import * as Calendar from 'expo-calendar'
import { getDb } from '../../db/client'
import { wallClockFields } from '../to-calendar-event'
import { loadDeviceCalendars, type DeviceCalendar } from './calendars'
import { parseEventRef, type DeviceEventRef } from './event-ref'
import { mapDeviceEvent } from './map-event'
import { nativeToRule } from './recurrence-map'
import { loadDeviceSettings, type DeviceCalendarSettings } from './settings'

export interface DeviceEventDetail {
  /** The reference this detail was loaded with. */
  id: string
  ref: DeviceEventRef
  title: string
  start_time: string
  end_time: string
  all_day: boolean
  location: string | null
  description: string | null
  member_id: string | null
  memberIds: string[]
  color_override: string | null
  recurrence_rule: string | null
  reminder_minutes: number | null
  readOnly: boolean
  recurring: boolean
  calendarId: string
  calendarName: string
  sourceName: string
}

/** A calendar that has disappeared from the device: its events can no longer be changed. */
function missingCalendar(id: string): DeviceCalendar {
  return { id, title: 'Calendar', color: null, sourceId: '', sourceName: '', sourceType: '', allowsModifications: false }
}

/** The first alarm that is a plain "N minutes before", as N. */
function reminderMinutes(alarms: readonly Calendar.Alarm[] | undefined): number | null {
  const offset = alarms?.find((a) => typeof a.relativeOffset === 'number' && a.relativeOffset < 0)?.relativeOffset
  return offset === undefined ? null : Math.round(-offset)
}

export function buildDeviceDetail(
  raw: Calendar.Event,
  calendar: DeviceCalendar | null,
  memberIds: readonly string[],
  tz: string
): DeviceEventDetail | null {
  const cal = calendar ?? missingCalendar(raw.calendarId)
  const event = mapDeviceEvent(raw, cal, memberIds)
  if (!event) return null
  const ref: DeviceEventRef = { eventId: event.eventId, start: event.start.toISOString() }
  const rule = nativeToRule(raw.recurrenceRule)
  return {
    id: event.key,
    ref,
    title: event.title,
    ...wallClockFields(event, tz),
    all_day: event.allDay,
    location: event.location,
    description: event.notes,
    member_id: memberIds[0] ?? null,
    memberIds: [...memberIds],
    color_override: memberIds.length > 0 ? null : event.color,
    recurrence_rule: rule,
    reminder_minutes: reminderMinutes(raw.alarms),
    readOnly: event.readOnly,
    recurring: !!raw.recurrenceRule,
    calendarId: cal.id,
    calendarName: cal.title,
    sourceName: cal.sourceName,
  }
}

export interface DetailDeps {
  getEvent(id: string, options: Calendar.RecurringEventOptions): Promise<Calendar.Event>
  calendars(): Promise<DeviceCalendar[]>
  settings(): Promise<DeviceCalendarSettings>
  tz: string
}

export function realDetailDeps(tz: string): DetailDeps {
  return {
    getEvent: (id, options) => Calendar.getEventAsync(id, options),
    calendars: loadDeviceCalendars,
    settings: async () => loadDeviceSettings(await getDb()),
    tz,
  }
}

/** Null when the reference is damaged or the event no longer exists. */
export async function loadDeviceEventDetail(refText: string, deps: DetailDeps): Promise<DeviceEventDetail | null> {
  const ref = parseEventRef(refText)
  if (!ref) return null
  let raw: Calendar.Event
  try {
    raw = await deps.getEvent(ref.eventId, { instanceStartDate: ref.start })
  } catch {
    return null
  }
  if (!raw) return null
  const [calendars, settings] = await Promise.all([deps.calendars(), deps.settings()])
  const calendar = calendars.find((c) => c.id === raw.calendarId) ?? null
  return buildDeviceDetail(raw, calendar, settings.members[raw.calendarId] ?? [], deps.tz)
}
