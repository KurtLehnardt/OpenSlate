/**
 * The detail of one device event occurrence (R6.1, R6.2, R6.5, R6.6), in the
 * shape the shared event detail screen and event form already read, so one
 * screen serves both kinds of event.
 */
import * as Calendar from 'expo-calendar'
import { getDb } from '../../db/client'
import { wallClockFields } from '../to-calendar-event'
import { reminderMinutes } from './alarms'
import { loadDeviceCalendars, type DeviceCalendar } from './calendars'
import { parseEventRef, type DeviceEventRef } from './event-ref'
import { mapDeviceEvent } from './map-event'
import { findOccurrenceDetailed, realOccurrenceDeps, type OccurrenceDeps } from './occurrence'
import { readNativeRepeat } from './recurrence-map'
import { loadDeviceSettings, resolveDeviceSettings, type DeviceCalendarSettings } from './settings'

export interface DeviceEventDetail {
  /** The reference this detail was loaded with. */
  id: string
  ref: DeviceEventRef
  title: string
  start_time: string
  end_time: string
  /** The instants start_time and end_time were made from (UTC ISO), for detailInZone. */
  startISO: string
  endISO: string
  all_day: boolean
  location: string | null
  description: string | null
  member_id: string | null
  memberIds: string[]
  color_override: string | null
  recurrence_rule: string | null
  /** The repeat has parts the form cannot show, so it is read only and never rewritten. */
  repeatLocked: boolean
  repeatDescription: string | null
  reminder_minutes: number | null
  /** The event's own alarms and availability, sent back unchanged on every edit (EventKit resets what is omitted). */
  alarms: Calendar.Alarm[]
  availability: string | null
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

export function buildDeviceDetail(
  raw: Calendar.Event,
  calendar: DeviceCalendar | null,
  memberIds: readonly string[],
  tz: string,
  /** The occurrence was found by its start inside a series, so it is part of a series whatever its own rule says. */
  viaSeries = false
): DeviceEventDetail | null {
  const cal = calendar ?? missingCalendar(raw.calendarId)
  const event = mapDeviceEvent(raw, cal, memberIds)
  if (!event) return null
  const ref: DeviceEventRef = { eventId: event.eventId, start: event.start.toISOString() }
  const repeat = readNativeRepeat(raw.recurrenceRule)
  return {
    id: event.key,
    ref,
    title: event.title,
    ...wallClockFields(event, tz),
    startISO: event.start.toISOString(),
    endISO: event.end.toISOString(),
    all_day: event.allDay,
    location: event.location,
    description: event.notes,
    member_id: memberIds[0] ?? null,
    memberIds: [...memberIds],
    color_override: memberIds.length > 0 ? null : event.color,
    recurrence_rule: repeat.rule,
    repeatLocked: repeat.locked,
    repeatDescription: repeat.description,
    reminder_minutes: reminderMinutes(raw.alarms),
    alarms: (raw.alarms ?? []).map((a) => ({ ...a })),
    availability: typeof raw.availability === 'string' ? raw.availability : null,
    readOnly: event.readOnly,
    // EventKit often reports a moved (detached) occurrence with no rule, but it still belongs to a series.
    recurring: !!raw.recurrenceRule || raw.isDetached === true || viaSeries,
    calendarId: cal.id,
    calendarName: cal.title,
    sourceName: cal.sourceName,
  }
}

/** The same detail with its times in `tz`: the household zone can change while the event is open. */
export function detailInZone(d: DeviceEventDetail, tz: string): DeviceEventDetail {
  return { ...d, ...wallClockFields({ start: new Date(d.startISO), end: new Date(d.endISO), allDay: d.all_day }, tz) }
}

export interface DetailDeps extends OccurrenceDeps {
  calendars(): Promise<DeviceCalendar[]>
  settings(): Promise<DeviceCalendarSettings>
  /** The ids of the household's active members, so a removed member does not change the colour. */
  activeMemberIds(): string[]
  tz: string
}

export function realDetailDeps(tz: string, activeMemberIds: () => string[]): DetailDeps {
  return {
    ...realOccurrenceDeps(),
    calendars: loadDeviceCalendars,
    settings: async () => loadDeviceSettings(await getDb()),
    activeMemberIds,
    tz,
  }
}

/** Null when the reference is damaged or the event no longer exists. */
export async function loadDeviceEventDetail(refText: string, deps: DetailDeps): Promise<DeviceEventDetail | null> {
  const ref = parseEventRef(refText)
  if (!ref) return null
  const found = await findOccurrenceDetailed(ref, deps)
  if (!found) return null
  const { raw, viaSeries } = found
  const [calendars, settings] = await Promise.all([deps.calendars(), deps.settings()])
  const calendar = calendars.find((c) => c.id === raw.calendarId) ?? null
  // The same members the list uses: only calendars that exist and members who are still active.
  const resolved = resolveDeviceSettings(settings, calendars, deps.activeMemberIds())
  return buildDeviceDetail(raw, calendar, resolved.members[raw.calendarId] ?? [], deps.tz, viaSeries)
}
