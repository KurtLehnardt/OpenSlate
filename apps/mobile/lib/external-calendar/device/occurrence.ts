/**
 * Finding one occurrence of a device event.
 *
 * expo-calendar 15.0.8 had a native bug in `getEvent(with:startDate:)`: asked
 * for an occurrence whose start differs from the series' first start it
 * returned the first event. The repository patches it (patches/), and this
 * file adds two defences that do not depend on the patch:
 *
 * - `findOccurrence` reads without an instance start and, for a repeating
 *   event, looks the occurrence up by start in the calendar, so a plain event
 *   is never lost to a mismatched start and a repeating one is the right
 *   occurrence.
 * - `probeNativeTarget` asks the native side for the occurrence the same way
 *   a write does and refuses when it is not the one the person tapped, so a
 *   write can never land on the wrong occurrence.
 */
import * as Calendar from 'expo-calendar'
import type { DeviceEventRef } from './event-ref'

export const sameInstant = (a: unknown, b: unknown): boolean => {
  const x = new Date(a as string).getTime()
  const y = new Date(b as string).getTime()
  return !Number.isNaN(x) && x === y
}

export interface OccurrenceDeps {
  getEvent(id: string, options?: Calendar.RecurringEventOptions): Promise<Calendar.Event>
  getEvents(calendarIds: string[], start: Date, end: Date): Promise<Calendar.Event[]>
}

export function realOccurrenceDeps(): OccurrenceDeps {
  return {
    getEvent: (id, options) => (options ? Calendar.getEventAsync(id, options) : Calendar.getEventAsync(id)),
    getEvents: (ids, start, end) => Calendar.getEventsAsync(ids, start, end),
  }
}

/** The events of `calendarId` that start exactly at `start`. */
export async function eventsStartingAt(deps: Pick<OccurrenceDeps, 'getEvents'>, calendarId: string, start: Date | string): Promise<Calendar.Event[]> {
  const from = new Date(start)
  const found = await deps.getEvents([calendarId], from, new Date(from.getTime() + 1000))
  return found.filter((e) => sameInstant(e.startDate, from))
}

/**
 * The occurrence `ref` names, or null when it is not on the calendar any more.
 * `viaSeries` is true when it was found by looking up its start in the
 * calendar because the event read by id was another occurrence of a series.
 */
export async function findOccurrenceDetailed(
  ref: DeviceEventRef,
  deps: OccurrenceDeps
): Promise<{ raw: Calendar.Event; viaSeries: boolean } | null> {
  let raw: Calendar.Event
  try {
    raw = await deps.getEvent(ref.eventId)
  } catch {
    return null
  }
  if (!raw) return null
  // A plain event has one start; the reference's start is only a hint and may be stale.
  if (!raw.recurrenceRule) return { raw, viaSeries: false }
  if (sameInstant(raw.startDate, ref.start)) return { raw, viaSeries: false }
  try {
    const at = await eventsStartingAt(deps, raw.calendarId, ref.start)
    const found = at.find((e) => e.id === ref.eventId)
    return found ? { raw: found, viaSeries: true } : null
  } catch {
    return null
  }
}

export async function findOccurrence(ref: DeviceEventRef, deps: OccurrenceDeps): Promise<Calendar.Event | null> {
  return (await findOccurrenceDetailed(ref, deps))?.raw ?? null
}

export const WRONG_OCCURRENCE =
  'OpenSlate could not find this occurrence of the repeating event, so nothing was changed. Open it in the Calendar app instead.'

/**
 * Resolves the event the way a native write does and throws unless it is the
 * one named by `ref`. Every write and delete runs this first. A repeating
 * event (or a detached occurrence, which EventKit may report without a rule)
 * is asked for by its instance start; a plain event is asked for by id alone
 * and must start at `ref.start`.
 */
export async function probeNativeTarget(
  ref: DeviceEventRef,
  deps: Pick<OccurrenceDeps, 'getEvent'>,
  recurring = true
): Promise<void> {
  let probe: Calendar.Event
  try {
    probe = recurring ? await deps.getEvent(ref.eventId, { instanceStartDate: ref.start }) : await deps.getEvent(ref.eventId)
  } catch {
    throw new Error(WRONG_OCCURRENCE)
  }
  if (!probe || !sameInstant(probe.startDate, ref.start)) throw new Error(WRONG_OCCURRENCE)
}
