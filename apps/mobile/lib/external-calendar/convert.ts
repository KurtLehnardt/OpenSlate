/**
 * ExternalEvent to the calendar views' entry shape (CalendarEventData, which
 * hooks/queries/useEventsQuery.ts builds for local events), so Month, Week, Day
 * and Schedule draw subscribed events with no change of their own.
 *
 * Times are wall-clock strings in the household zone. An all-day event runs from
 * midnight to 23:59:59 of its last day, the way a local all-day event is stored.
 * The label line shows the source name where a local event shows member names,
 * and the colour is the source's.
 */
import type { CalendarEventData } from '../../hooks/queries/useEventsQuery'
import { deviceTimeZone, toWallClock } from '../wallclock'
import type { ExternalEvent, ExternalSourceKind } from './types'

export interface ExternalMember {
  id: string
  name: string
  color: string
}

export interface ExternalRef {
  key: string
  sourceKind: ExternalSourceKind
  sourceId: string
  sourceName: string
}

/** The marker an entry carries when it came from an outside calendar. */
export type ExternalCalendarEvent = CalendarEventData & { external: ExternalRef }

export function isExternalCalendarEvent(e: object): e is ExternalCalendarEvent {
  const marker = (e as { external?: unknown }).external
  return typeof marker === 'object' && marker !== null
}

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

export interface ExternalConvertContext {
  /** The household zone: timed events are shown in it. */
  timezone: string
  /** The zone all-day events sit in (default: the device zone, where providers put their midnights). */
  allDayZone?: string
  members: readonly ExternalMember[]
}

export function externalToCalendarEvent(e: ExternalEvent, ctx: ExternalConvertContext): ExternalCalendarEvent {
  const zone = e.allDay ? (ctx.allDayZone ?? deviceTimeZone()) : ctx.timezone
  const startWall = toWallClock(e.start, zone)
  const endWall = toWallClock(e.end, zone)
  let start_time = startWall
  let end_time = endWall
  if (e.allDay) {
    const first = startWall.slice(0, 10)
    // The end is the midnight after the last day.
    let last = addDays(endWall.slice(0, 10), endWall.slice(11) === '00:00:00' ? -1 : 0)
    if (last < first) last = first
    start_time = `${first}T00:00:00`
    end_time = `${last}T23:59:59`
  }
  const assignees = e.memberIds.map((id) => ctx.members.find((m) => m.id === id)).filter((m): m is ExternalMember => !!m)
  const ref: ExternalRef = { key: e.key, sourceKind: e.sourceKind, sourceId: e.sourceId, sourceName: e.sourceName }
  return {
    id: e.key,
    title: e.title,
    start_time,
    end_time,
    all_day: e.allDay,
    location: e.location ?? undefined,
    description: e.notes ?? undefined,
    color_override: e.color ?? undefined,
    members: { name: e.sourceName, color: e.color ?? '' },
    memberIds: [...e.memberIds],
    assignees: assignees.map((m) => ({ id: m.id, name: m.name, color: m.color })),
    // Read only: the calendar screen opens the read-only detail for these, never the editor.
    isSynced: true,
    external: ref,
  }
}

interface Sortable {
  id: string
  start_time: string
}

/** Local and subscribed entries in one list, sorted by start then id. Returns `local` itself when there is nothing external. */
export function mergeCalendarEvents<A extends Sortable, B extends Sortable>(local: A[], external: B[]): (A | B)[] {
  if (external.length === 0) return local
  return [...local, ...external].sort((a, b) => (a.start_time < b.start_time ? -1 : a.start_time > b.start_time ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}
