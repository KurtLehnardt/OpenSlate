/**
 * An ExternalEvent as the entry the calendar views already take
 * (CalendarEventData), so no view needs to know where an event comes from.
 */
import type { CalendarEventData } from '../../hooks/queries/useEventsQuery'
import { isEventColor } from '../event-colors'
import { avatarOf, joinNames } from '../member-assign'
import { deviceTimeZone, toWallClock } from '../wallclock'
import type { ExternalEvent } from './types'

export interface ExternalAdapterContext {
  /** The household time zone (the wall-clock strings are in it). */
  tz: string
  members: readonly { id: string; name: string; color: string; avatar_url?: string | null }[]
}

/** What a view reads from an external entry, besides the usual fields. */
export type ExternalCalendarEvent = CalendarEventData & {
  external: ExternalEvent
  sourceName: string
  readOnly: boolean
}

export const FAMILY_LABEL = 'Family'

/**
 * Wall-clock start and end. Timed events are placed in the household zone; an
 * all-day event is on whole days of the calendar, whatever the zone is.
 */
export function wallClockFields(event: Pick<ExternalEvent, 'start' | 'end' | 'allDay'>, tz: string): { start_time: string; end_time: string } {
  if (event.allDay) {
    const local = deviceTimeZone()
    return { start_time: toWallClock(event.start, local), end_time: toWallClock(event.end, local) }
  }
  return { start_time: toWallClock(event.start, tz), end_time: toWallClock(event.end, tz) }
}

export function isExternalCalendarEvent(event: { external?: unknown } | null | undefined): event is ExternalCalendarEvent {
  return !!event && typeof event === 'object' && 'external' in event && !!event.external
}

export function externalToCalendarEvent(event: ExternalEvent, ctx: ExternalAdapterContext): ExternalCalendarEvent {
  const byId = new Map(ctx.members.map((m) => [m.id, m]))
  const assignees = event.memberIds.flatMap((id) => {
    const m = byId.get(id)
    return m ? [{ id: m.id, name: m.name, color: m.color, ...avatarOf(m) }] : []
  })
  const { start_time, end_time } = wallClockFields(event, ctx.tz)
  // A subscribed calendar is one thing with one colour and name, whoever it is for; a device event takes its members'.
  const bySource = event.sourceKind === 'ics'
  const sourceColor = isEventColor(event.color) ? event.color : undefined
  return {
    id: event.key,
    title: event.title,
    start_time,
    end_time,
    all_day: event.allDay,
    location: event.location ?? undefined,
    description: event.notes ?? undefined,
    // The calendar's own colour is data; for a device event with members, the member's colour wins (resolveEventColor).
    color_override: bySource || assignees.length === 0 ? sourceColor : undefined,
    member_id: assignees[0]?.id,
    memberIds: assignees.map((a) => a.id),
    assignees,
    members: bySource
      ? { name: event.sourceName, color: sourceColor ?? '' }
      : assignees.length > 0
        ? { name: joinNames(assignees.map((a) => a.name)), color: assignees[0].color }
        : { name: FAMILY_LABEL, color: '' },
    isSynced: false,
    // A meal category's swatch key: the views resolve it with the current theme (resolveEventColor).
    ...(event.swatch ? { swatch: event.swatch } : {}),
    external: event,
    sourceName: event.sourceName,
    readOnly: event.readOnly,
  }
}
