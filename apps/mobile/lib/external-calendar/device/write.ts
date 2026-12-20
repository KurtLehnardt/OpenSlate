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
import { deviceTimeZone, parseWallClock } from '../../wallclock'
import { mergeAlarms } from './alarms'
import type { DeviceEventRef } from './event-ref'
import { eventsStartingAt, probeNativeTarget, realOccurrenceDeps } from './occurrence'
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

/** What the writer needs to know about the event being changed (a DeviceEventDetail fits). */
export interface DeviceEventOriginal {
  recurring: boolean
  readOnly: boolean
  calendarId: string
  all_day: boolean
  /** The event's own wall-clock times, so an edit that leaves them alone does not send them. */
  start_time: string
  end_time: string
  recurrence_rule: string | null
  /** The repeat has parts the form cannot show: it is never rewritten. */
  repeatLocked: boolean
  reminder_minutes: number | null
  /** EventKit resets what an update omits, so these are always sent back. */
  alarms: readonly Calendar.Alarm[]
  availability: string | null
}

/** EventKit details plus the flag the patched native module reads to remove a repeat. */
type NativeDetails = Partial<Calendar.Event> & { clearRecurrenceRule?: boolean }

const READ_ONLY = 'This event is read only (its calendar is read only, or someone else organizes it), so it cannot be changed.'
const NOT_ALL = 'This applies to one event or to all future events. "All events" is not available for a device calendar.'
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

/** True when the form's wall-clock value is the event's own, to the minute (the form has no seconds). */
function sameWallClock(form: string, own: string, allDay: boolean): boolean {
  const n = allDay ? 10 : 16
  return form.slice(0, n) === own.slice(0, n)
}

function alarmsFor(minutes: number | null | undefined): Calendar.Alarm[] {
  return minutes ? [{ relativeOffset: -minutes }] : []
}

function span(ref: DeviceEventRef, recurring: boolean, mode: EditMode | undefined): Calendar.RecurringEventOptions | undefined {
  // EventKit has no "whole series" span here; never turn it into "this and future" by accident.
  if (mode === 'all') throw new Error(NOT_ALL)
  if (!recurring) return undefined
  if (!mode) throw new Error(CHOOSE)
  return { futureEvents: mode !== 'this', instanceStartDate: ref.start }
}

const NOT_CONFIRMED =
  'The change may not have reached the event you picked. Check it in the Calendar app before trying again.'
const STILL_THERE = 'The event is still on the calendar. Check it in the Calendar app before trying again.'
const CHANGE_REPEAT = 'To change or stop a repeat, choose "All future events".'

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
  const details: NativeDetails = {
    title: input.title,
    allDay: !!input.all_day,
    location: input.location ?? '',
    notes: input.description ?? '',
    // EventKit resets alarms and availability to empty when they are omitted, so the event's own are sent back.
    alarms: mergeAlarms(original.alarms, input.reminder_minutes),
  }
  // Times the person did not touch are not sent: sending them rounds an event that is not on a minute mark and,
  // for "All future", would move every later occurrence. The native side keeps what is omitted.
  const timesUnchanged =
    !!input.all_day === original.all_day &&
    sameWallClock(input.start_time, original.start_time, original.all_day) &&
    sameWallClock(input.end_time || input.start_time, original.end_time, original.all_day)
  if (!timesUnchanged) {
    details.startDate = startDate
    details.endDate = endDate
  }
  if (original.availability) details.availability = original.availability as Calendar.Availability
  // An all-day event has no zone; make the zone of a timed event explicit when it stops being all-day.
  if (original.all_day && !input.all_day) details.timeZone = deviceTimeZone()
  if (!original.repeatLocked && !sameRule(input.recurrence_rule, original.recurrence_rule)) {
    // The Calendar app only changes a repeat for "All future events".
    if (original.recurring && args.editMode === 'this') throw new Error(CHANGE_REPEAT)
    const rule = ruleToNative(input.recurrence_rule)
    if (!rule.ok) throw new Error(rule.reason)
    if (rule.rule) {
      details.recurrenceRule = rule.rule
    } else {
      // The native module ignores a null rule, so removal is a flag (see patches/expo-calendar).
      details.clearRecurrenceRule = true
    }
  }
  await probeNativeTarget(ref, realOccurrenceDeps(), original.recurring)
  const id = await Calendar.updateEventAsync(ref.eventId, details, options)
  if (original.recurring) {
    const at = await eventsStartingAt(realOccurrenceDeps(), original.calendarId, details.startDate ?? ref.start)
    if (!at.some((e) => e.title === input.title)) throw new Error(NOT_CONFIRMED)
  }
  return id
}

export async function deleteDeviceEvent(args: {
  ref: DeviceEventRef
  original: Pick<DeviceEventOriginal, 'recurring' | 'readOnly' | 'calendarId'>
  editMode?: EditMode
}): Promise<void> {
  if (args.original.readOnly) throw new Error(READ_ONLY)
  const options = span(args.ref, args.original.recurring, args.editMode)
  await probeNativeTarget(args.ref, realOccurrenceDeps(), args.original.recurring)
  await Calendar.deleteEventAsync(args.ref.eventId, options)
  if (args.original.recurring) {
    const left = await eventsStartingAt(realOccurrenceDeps(), args.original.calendarId, args.ref.start)
    if (left.some((e) => e.id === args.ref.eventId)) throw new Error(STILL_THERE)
  }
}
