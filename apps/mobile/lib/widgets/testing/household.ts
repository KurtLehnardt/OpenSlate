/**
 * An invented household for the tests of the builder, written as short as the fixtures are
 * (modules/openslate-widgets/fixtures/*.input.json).
 */
import type { CalendarEventData } from '../../calendar-event'
import { formatHHmm, type TimeFormatPreference } from '../../dates'
import { externalToCalendarEvent } from '../../external-calendar/to-calendar-event'
import type { ExternalEvent, ExternalSourceKind } from '../../external-calendar/types'
import { joinNames } from '../../member-assign'
import type { SwatchKey } from '../../meal-plan/categories'
import { parseWallClock } from '../../wallclock'
import { buildPalette, DEFAULT_THEME_MODE } from '../../../theme/themes'
import type { SnapshotInput } from '../snapshot'

export interface MemberDescription {
  id: string
  name: string
  color: string
  avatar_url?: string
  deleted_at?: string
}

export interface EventDescription {
  id: string
  title: string
  /** 'YYYY-MM-DDTHH:mm' in the household's zone; 'YYYY-MM-DD' for an all-day event. */
  start: string
  /** Left out: a timed event without an end, or an all-day event of one day. */
  end?: string
  members?: string[]
  color?: string
  place?: string
  notes?: string
  /** An event of another calendar. */
  source?: ExternalSourceKind
  calendar?: string
  swatch?: SwatchKey
  /** The source's own id of the event, when it is not `id`. */
  eventId?: string
}

export interface TaskDescription {
  id: string
  members?: string[]
  /** A preset ('daily', 'weekly', 'monthly'), an RRULE, or left out for a chore without a repeat. */
  repeat?: string
  due?: string
  /** A chore that comes back this many days after it was done. */
  everyDays?: number
  /** 'YYYY-MM-DDTHH:mm' in the household's zone, and who did it. */
  done?: { at: string; by: string }[]
  /** The same for "skip for today". */
  skipped?: { at: string; by: string }[]
}

export interface HouseholdDescription {
  /** 'YYYY-MM-DDTHH:mm' in the household's zone. */
  now: string
  timezone: string
  clock?: TimeFormatPreference
  partial?: boolean
  members: MemberDescription[]
  events: EventDescription[]
  tasks: TaskDescription[]
}

export const instant = (wall: string, zone: string): number => parseWallClock(`${wall}:00`, zone).getTime()

export function eventOf(e: EventDescription, members: readonly MemberDescription[], zone: string): CalendarEventData {
  const allDay = e.start.length === 10
  const assignees = (e.members ?? []).flatMap((id) => members.filter((m) => m.id === id && !m.deleted_at))
  if (e.source) {
    // All-day events of other calendars sit on whole days of the device's calendar (external-calendar/types.ts).
    const day = (key: string, late: boolean) => {
      const [y, m, d] = key.split('-').map(Number)
      return late ? new Date(y, m - 1, d, 23, 59, 59, 999) : new Date(y, m - 1, d)
    }
    const start = allDay ? day(e.start, false) : new Date(instant(e.start, zone))
    const end = allDay ? day(e.end ?? e.start, true) : new Date(e.end ? instant(e.end, zone) : start.getTime())
    const external: ExternalEvent = {
      // The same on every computer: a whole day starts at another instant in each time zone of the machine.
      key: `${e.source}:c1:${e.eventId ?? e.id}:${allDay ? `${e.start}T00:00:00.000Z` : start.toISOString()}`,
      sourceKind: e.source,
      sourceId: 'c1',
      sourceName: e.calendar ?? 'Calendar',
      eventId: e.eventId ?? e.id,
      title: e.title,
      start,
      end,
      allDay,
      location: e.place ?? null,
      notes: e.notes ?? null,
      color: e.color ?? null,
      swatch: e.swatch,
      memberIds: e.members ?? [],
      readOnly: true,
    }
    return externalToCalendarEvent(external, { tz: zone, members })
  }
  return {
    id: e.id,
    title: e.title,
    start_time: allDay ? `${e.start}T00:00:00` : `${e.start}:00`,
    end_time: allDay ? `${e.end ?? e.start}T23:59:59` : e.end && `${e.end}:00`,
    all_day: allDay,
    location: e.place,
    description: e.notes,
    color_override: e.color,
    members: assignees.length > 0 ? { name: joinNames(assignees.map((m) => m.name)), color: assignees[0].color } : null,
    memberIds: assignees.map((m) => m.id),
    assignees,
  }
}

export function taskOf(t: TaskDescription, zone: string): SnapshotInput['tasks'][number] {
  const rows = <S extends 'done' | 'skipped'>(list: TaskDescription['done'], status: S) =>
    (list ?? []).map(({ at, by }) => ({ member_id: by, completed_at: new Date(instant(at, zone)).toISOString(), status }))
  const done = rows(t.done, 'done')
  const completions = [...done, ...rows(t.skipped, 'skipped')]
  // As repos.tasks.listWithCompletions: only what was done counts as last done.
  const newest: Record<string, string> = {}
  for (const c of done) if (!newest[c.member_id] || newest[c.member_id] < c.completed_at) newest[c.member_id] = c.completed_at
  return {
    id: t.id,
    assigned_member_id: t.members?.[0] ?? null,
    memberIds: t.members ?? [],
    recurrence: t.repeat ?? null,
    due_date: t.due ?? null,
    ...(t.everyDays ? { repeat_mode: 'completion' as const, repeat_every_days: t.everyDays } : {}),
    created_at: '2027-01-01T12:00:00.000Z',
    completions,
    lastDoneAt: done.map((c) => c.completed_at).sort().pop() ?? null,
    lastDoneBy: newest,
  }
}

export const PALETTE = buildPalette(DEFAULT_THEME_MODE === 'auto' ? 'light' : DEFAULT_THEME_MODE)

export function inputOf(h: HouseholdDescription, routeFor: SnapshotInput['routeFor']): SnapshotInput {
  return {
    now: instant(h.now, h.timezone),
    timezone: h.timezone,
    events: h.events.map((e) => eventOf(e, h.members, h.timezone)),
    partial: h.partial ?? false,
    tasks: h.tasks.map((t) => taskOf(t, h.timezone)),
    members: h.members,
    format: (value) => formatHHmm(value, h.clock ?? '12h'),
    palette: PALETTE,
    routeFor,
  }
}
