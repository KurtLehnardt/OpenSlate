/**
 * Writing device events through EventKit (R5, R6). The form's values are
 * wall-clock strings in the household zone; EventKit takes instants.
 *
 * An edit sends only the fields the form can change, so attendees, URLs and
 * the rest stay as they are; the reminder and the repeat are sent only when
 * they changed. A repeating event never changes without an explicit choice of
 * "This event only" or "All future events" (EventKit's futureEvents).
 */
import * as Calendar from 'expo-calendar'
import type { EditMode } from '../../event-series'
import { sameRule } from '../../event-repeat'
import { parseWallClock } from '../../wallclock'
import type { DeviceEventRef } from './event-ref'
import { ruleToNative } from './recurrence-map'

/** The values the event form saves. */
export interface DeviceEventInput {
  title: string
  start_time: string
  end_time?: string | null
  all_day?: boolean | null
  location?: string | null
  description?: string | null
  recurrence_rule?: string | null
  reminder_minutes?: number | null
}

/** What the writer needs to know about the event being changed. */
export interface DeviceEventOriginal {
  recurring: boolean
  readOnly: boolean
  recurrence_rule: string | null
  reminder_minutes: number | null
}

const READ_ONLY = 'This calendar is read only, so the event cannot be changed.'
const CHOOSE = 'Choose "This event only" or "All future events" for a repeating event.'

function dateParts(wall: string): [number, number, number] {
  const [y, m, d] = wall.slice(0, 10).split('-').map(Number)
  return [y, m - 1, d]
}

function times(input: DeviceEventInput, tz: string): { startDate: Date; endDate: Date } {
  if (input.all_day) {
    const [sy, sm, sd] = dateParts(input.start_time)
    const [ey, em, ed] = dateParts(input.end_time || input.start_time)
    return { startDate: new Date(sy, sm, sd, 0, 0, 0), endDate: new Date(ey, em, ed, 23, 59, 59) }
  }
  const startDate = parseWallClock(input.start_time, tz)
  const endDate = input.end_time ? parseWallClock(input.end_time, tz) : new Date(startDate.getTime() + 3600_000)
  return { startDate, endDate }
}

function alarmsFor(minutes: number | null | undefined): Calendar.Alarm[] {
  return minutes ? [{ relativeOffset: -minutes }] : []
}

function span(ref: DeviceEventRef, recurring: boolean, mode: EditMode | undefined): Calendar.RecurringEventOptions | undefined {
  if (!recurring) return undefined
  if (!mode) throw new Error(CHOOSE)
  return { futureEvents: mode !== 'this', instanceStartDate: ref.start }
}

export async function createDeviceEvent(calendarId: string, input: DeviceEventInput, tz: string): Promise<string> {
  const rule = ruleToNative(input.recurrence_rule)
  if (!rule.ok) throw new Error(rule.reason)
  const { startDate, endDate } = times(input, tz)
  const details: Partial<Calendar.Event> = { title: input.title, startDate, endDate, allDay: !!input.all_day }
  if (!input.all_day) details.timeZone = tz
  if (input.location) details.location = input.location
  if (input.description) details.notes = input.description
  if (rule.rule) details.recurrenceRule = rule.rule
  if (input.reminder_minutes) details.alarms = alarmsFor(input.reminder_minutes)
  return Calendar.createEventAsync(calendarId, details)
}

export async function updateDeviceEvent(args: {
  ref: DeviceEventRef
  input: DeviceEventInput
  tz: string
  original: DeviceEventOriginal
  editMode?: EditMode
}): Promise<string> {
  const { ref, input, tz, original } = args
  if (original.readOnly) throw new Error(READ_ONLY)
  const options = span(ref, original.recurring, args.editMode)
  const { startDate, endDate } = times(input, tz)
  const details: Partial<Calendar.Event> = {
    title: input.title,
    startDate,
    endDate,
    allDay: !!input.all_day,
    location: input.location ?? '',
    notes: input.description ?? '',
  }
  if (!sameRule(input.recurrence_rule, original.recurrence_rule)) {
    const rule = ruleToNative(input.recurrence_rule)
    if (!rule.ok) throw new Error(rule.reason)
    details.recurrenceRule = rule.rule
  }
  if ((input.reminder_minutes ?? null) !== (original.reminder_minutes ?? null)) {
    details.alarms = alarmsFor(input.reminder_minutes)
  }
  return Calendar.updateEventAsync(ref.eventId, details, options)
}

export async function deleteDeviceEvent(args: {
  ref: DeviceEventRef
  original: Pick<DeviceEventOriginal, 'recurring' | 'readOnly'>
  editMode?: EditMode
}): Promise<void> {
  if (args.original.readOnly) throw new Error(READ_ONLY)
  await Calendar.deleteEventAsync(args.ref.eventId, span(args.ref, args.original.recurring, args.editMode))
}
