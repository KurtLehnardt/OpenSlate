/**
 * The content of the file that the Home Screen widgets read (issue #253, docs/specs/widgets.md, sections 2, 4 and 5):
 * what they show now, and after every change that the clock alone brings, for up to seven days.
 *
 * Pure: everything comes as an argument, and it reads no database, no clock and no calendar. The rules are those of the
 * Today screen (lib/today/agenda.ts, lib/today/chores.ts) and so are nearly all words (lib/today/words.ts).
 *
 * A field that is added here is shown on a Home Screen. snapshot.test.ts names every one, so that a new one needs a
 * decision (section 6.2).
 */
import { SNAPSHOT_MAX_BYTES, SNAPSHOT_VERSION } from '../../modules/openslate-widgets'
import type { Palette } from '../../theme/colors'
import type { CalendarEventData } from '../calendar-event'
import { dayKeyForms } from '../dates'
import { isEventColor, resolveEventColor } from '../event-colors'
import { isExternalCalendarEvent } from '../external-calendar/to-calendar-event'
import type { ExternalEvent } from '../external-calendar/types'
import { routerCanRead } from '../incoming-link'
import { joinNames } from '../member-assign'
import { memberInitial } from '../member-avatar'
import type { BoardableTask } from '../task-board'
import type { ProgressMember, ProgressTask } from '../task-progress'
import { usableZone } from '../taskDay'
import { addDaysTo, agendaRange, buildAgenda, type Agenda, type AllDayEvent } from '../today/agenda'
import { choreColumns, choreRows, choreWallHref, NO_CHORES_TODAY } from '../today/chores'
import { calmText, cardSentence, dayHeading, dayOfText, rowSentence, rowTime, rowWhen, untilText, UNREAD_WORDS, type FormatHHmm, type WordedEvent } from '../today/words'
import { parseWallClock, toWallClock } from '../wallclock'
import { ALL_DAY, asOfDay, asOfTime, capitalised, clip, MAX_TEXT_CHARS, NEXT_LABEL, NOW_LABEL, NOW_LEAD, TODAY_LABEL } from './words'

/** Today and the six days after it. */
export const SNAPSHOT_DAYS = 7
/** A household with more than fits is given fewer days, down to this many. */
export const MIN_DAYS = 2
export const MAX_EVENTS = 150
export const MAX_STATES = 300
/** How many events of the next day that has any are listed. */
export const AFTER_EVENTS = 6
/** States closer together than this become one (section 4.2). */
export const CLOSEST_STATES_S = 5 * 60
/** When two days are still too much: how many events each list of a state may have, one try after the other. */
const LIST_CAPS = [12, 8, 5, 3, 2, 1, 0]

/** One event as one line says it. The same event has another entry where other words are said of it. */
export interface SnapshotEvent {
  title: string
  /** What stands in front of the title in a list: when it starts, "All day" or "Now". */
  lead: string
  /** What stands below the title on the card: "4:30 to 5:30 PM", "until 5:30 PM", "Day 2 of 3". */
  time: string
  /** '#RRGGBB', or null for the accent of the widget. */
  color: string | null
  /** The VoiceOver label. */
  say: string
  link: string
}

export interface SnapshotCard {
  kind: 'next' | 'now' | 'over' | 'empty'
  /** "Next", "Now", "Today"; null without an event. */
  label: string | null
  /** Index into `events`. Without a time left today it is the first all-day event, or null. */
  event: number | null
  /** "Nothing planned today" and the like, when nothing with a time is left; null while a calendar is unread. */
  text: string | null
}

export interface SnapshotState {
  /** Seconds since 1970. */
  from: number
  /** "Thursday, May 13". */
  day: string
  dayLink: string
  /** "As of Tuesday", from the day after the one the file was written on. */
  note: string | null
  /** "Some calendars could not be loaded". */
  unread: string | null
  card: SnapshotCard
  allDay: number[]
  running: number[]
  later: number[]
  /** How many of today's events were left out to keep the file small. */
  more: number
  /** The first events of the next day that has any. */
  after: { day: string; dayLink: string; events: number[]; more: number } | null
}

export interface SnapshotChoreRow {
  name: string
  /** The letter in the circle; null for "Anyone", which has a symbol. */
  mark: string | null
  color: string | null
  done: number
  total: number
  say: string
  link: string
}

/** The chores of one day. */
export interface SnapshotChores {
  from: number
  note: string
  rows: SnapshotChoreRow[]
  /** People who have chores and no row. */
  more: number
  /** "No chores today" without rows. */
  text: string | null
  /** The chore wall. */
  link: string
}

export interface Snapshot {
  version: number
  builtAt: number
  /** From this instant on the file says nothing any more. */
  until: number
  events: SnapshotEvent[]
  states: SnapshotState[]
  chores: SnapshotChores[]
}

export interface SnapshotInput {
  /** Epoch ms. */
  now: number
  /** The household's IANA zone. */
  timezone: string
  /** What the calendar shows in snapshotRange (lib/calendar-events.ts `calendarEvents`). */
  events: readonly CalendarEventData[]
  /** Some calendar could not be read, so events may be missing. */
  partial: boolean
  /** As repos.tasks.listWithCompletions gives them for the Today screen. */
  tasks: readonly (ProgressTask & BoardableTask)[]
  members: readonly ProgressMember[]
  /** The household's choice of 12 or 24 hours (useTimeFormat's formatHHmm). */
  format: FormatHHmm
  /** For the colour of a repeating meal, which is its category's in the theme (resolveEventColor). */
  palette: Palette
  /** The screen that opens an event of another calendar (lib/external-calendar/providers.ts routeForExternalEvent). */
  routeFor: (event: ExternalEvent) => string | null
}

const seconds = (ms: number) => Math.floor(ms / 1000)
const dayStart = (day: string, zone: string) => parseWallClock(`${day}T00:00:00`, zone).getTime()
const todayAt = (now: number, timezone: string) => {
  const zone = usableZone(new Date(now), timezone)
  return { zone, today: toWallClock(new Date(now), zone).slice(0, 10) }
}

/** What the caller has to read the events for: the last day of the file looks a week ahead, as the Today screen does. */
export function snapshotRange(now: number, timezone: string): { start: string; end: string } {
  const { today } = todayAt(now, timezone)
  return { start: agendaRange(today).start, end: agendaRange(addDaysTo(today, SNAPSHOT_DAYS - 1)).end }
}

/** The length of `text` in UTF-8, which is what the widget's limit counts. */
export function utf8Bytes(text: string): number {
  let bytes = 0
  for (const ch of text) {
    const code = ch.codePointAt(0)!
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
  }
  return bytes
}

const dayLink = (day: string) => `skylite:///calendar?day=${day}`
const hexOrNull = (color: string | null | undefined) => (isEventColor(color) ? color.trim() : null)

/** A state with its events as they will be listed, before they are numbered. */
interface Draft {
  from: number
  /** 'YYYY-MM-DD'. */
  key: string
  note: string | null
  card: Omit<SnapshotCard, 'event'> & { event: SnapshotEvent | null }
  allDay: SnapshotEvent[]
  running: SnapshotEvent[]
  later: SnapshotEvent[]
  after: { key: string; events: SnapshotEvent[]; more: number } | null
}

/** What one event says, in each of the places it can stand. */
function entries({ format, palette, routeFor }: SnapshotInput) {
  /** Only what may be said on a Home Screen: no place, no notes, no name of a calendar (section 2.3). */
  const worded = (event: CalendarEventData): WordedEvent => {
    const assignees = (event.assignees ?? []).map((m) => ({ name: clip(m.name) }))
    return {
      id: event.id,
      title: clip(event.title),
      start_time: event.start_time,
      end_time: event.end_time,
      assignees,
      members: assignees.length > 0 ? { name: joinNames(assignees.map((m) => m.name)) } : null,
    }
  }

  const route = (event: CalendarEventData & { external?: unknown }): string | null => {
    if (!isExternalCalendarEvent(event)) return `/event/${encodeURIComponent(event.id)}`
    try {
      return routeFor(event.external)
    } catch {
      return null
    }
  }

  const entry = (event: CalendarEventData, day: string, words: Pick<SnapshotEvent, 'lead' | 'time' | 'say'>): SnapshotEvent => {
    const path = route(event)
    const url = path ? `skylite://${path}` : null
    return {
      title: clip(event.title),
      ...words,
      color: hexOrNull(resolveEventColor(event, '', palette)),
      link: url && routerCanRead(url) ? url : dayLink(day),
    }
  }

  return {
    /** Still to come, today or on a later day. */
    coming(event: CalendarEventData, allDay: boolean, day: string): SnapshotEvent {
      const words = worded(event)
      const when = rowWhen(words, allDay, format)
      return entry(event, day, { lead: rowTime(words, allDay, format), time: when, say: rowSentence(words, when) })
    },
    on(event: CalendarEventData, today: string): SnapshotEvent {
      const words = worded(event)
      const until = untilText(words, today, format)
      return entry(event, today, { lead: NOW_LEAD, time: until, say: `${NOW_LABEL}, ${until}: ${cardSentence({ kind: 'now', event: words }, format)}` })
    },
    allDay({ event, day, days }: AllDayEvent<CalendarEventData>, today: string): SnapshotEvent {
      const detail = dayOfText(day, days)
      return entry(event, today, {
        lead: ALL_DAY,
        time: detail ? capitalised(detail) : ALL_DAY,
        say: rowSentence(worded(event), detail ? `${ALL_DAY}, ${detail}` : ALL_DAY),
      })
    },
  }
}

function draft(agenda: Agenda<CalendarEventData>, at: number, builtDay: string, partial: boolean, say: ReturnType<typeof entries>): Draft {
  const { today, card } = agenda
  const allDay = agenda.allDay.map((e) => say.allDay(e, today))
  const next = agenda.days[0]
  return {
    from: seconds(at),
    key: today,
    note: today === builtDay ? null : asOfDay(builtDay),
    card:
      card.kind === 'next'
        ? { kind: 'next', label: NEXT_LABEL, event: say.coming(card.event, false, today), text: null }
        : card.kind === 'now'
          ? { kind: 'now', label: NOW_LABEL, event: say.on(card.event, today), text: null }
          : {
              kind: card.kind,
              label: card.kind === 'empty' && allDay.length > 0 ? TODAY_LABEL : null,
              event: card.kind === 'empty' ? (allDay[0] ?? null) : null,
              text: partial ? null : calmText(card.kind, allDay.length > 0),
            },
    allDay,
    running: agenda.running.map((e) => say.on(e, today)),
    later: agenda.later.map((e) => say.coming(e, false, today)),
    after: next
      ? {
          key: next.key,
          events: next.events.slice(0, AFTER_EVENTS).map((e) => say.coming(e.event, e.allDay, next.key)),
          more: Math.max(0, next.events.length - AFTER_EVENTS),
        }
      : null,
  }
}

/**
 * States closer together than five minutes become one: the last of them, at the time of the first. A midnight begins a
 * new day and is never moved. A state that then says what the one before it says is left out.
 */
function settle(drafts: readonly Draft[]): Draft[] {
  const spaced: Draft[] = []
  for (const state of drafts) {
    const last = spaced[spaced.length - 1]
    if (last && last.key === state.key && state.from - last.from < CLOSEST_STATES_S) spaced[spaced.length - 1] = { ...state, from: last.from }
    else spaced.push(state)
  }
  const said = (state: Draft) => JSON.stringify({ ...state, from: 0 })
  return spaced.filter((state, i) => i === 0 || said(state) !== said(spaced[i - 1]))
}

/** The states before `until`, their events numbered, each list cut to `cap` events. */
function number(drafts: readonly Draft[], until: number, cap: number, partial: boolean): Pick<Snapshot, 'events' | 'states'> {
  const events: SnapshotEvent[] = []
  const numbers = new Map<string, number>()
  const n = (event: SnapshotEvent): number => {
    const key = JSON.stringify(event)
    let i = numbers.get(key)
    if (i === undefined) {
      i = events.push(event) - 1
      numbers.set(key, i)
    }
    return i
  }
  const states = drafts
    .filter((d) => d.from < until)
    .map((d): SnapshotState => {
      const shown = (list: readonly SnapshotEvent[]) => list.slice(0, cap).map(n)
      const left = (list: readonly SnapshotEvent[]) => Math.max(0, list.length - cap)
      return {
        from: d.from,
        day: dayKeyForms(d.key)[0],
        dayLink: dayLink(d.key),
        note: d.note,
        unread: partial ? UNREAD_WORDS.some : null,
        card: { ...d.card, event: d.card.event ? n(d.card.event) : null },
        allDay: shown(d.allDay),
        running: shown(d.running),
        later: shown(d.later),
        more: left(d.allDay) + left(d.running) + left(d.later),
        after: d.after
          ? {
              day: dayHeading(d.after.key, d.key),
              dayLink: dayLink(d.after.key),
              events: shown(d.after.events),
              more: d.after.more + left(d.after.events),
            }
          : null,
      }
    })
  return { events, states }
}

/** The chores of each day of the file: today as they are, a later day at its start, as if nobody ticked until then. */
function choreDays({ now, tasks, members, format }: SnapshotInput, zone: string, today: string): SnapshotChores[] {
  return Array.from({ length: SNAPSHOT_DAYS }, (_, i) => {
    const day = addDaysTo(today, i)
    const at = i === 0 ? now : dayStart(day, zone)
    const { shown, hidden } = choreRows(choreColumns(tasks, members, zone, day, new Date(at)))
    return {
      from: seconds(at),
      note: i === 0 ? asOfTime(format(toWallClock(new Date(now), zone).slice(11, 16))) : asOfDay(today),
      rows: shown.map((column) => ({
        name: clip(column.name),
        mark: column.memberId === null ? null : memberInitial(clip(column.name)),
        color: hexOrNull(column.color),
        done: column.done,
        total: column.total,
        say: clip(column.a11yLabel, 2 * MAX_TEXT_CHARS),
        link: `skylite://${choreWallHref(column.id)}`,
      })),
      more: hidden.length,
      text: shown.length > 0 ? null : NO_CHORES_TODAY,
      link: `skylite://${choreWallHref()}`,
    }
  })
}

export interface BuiltSnapshot {
  snapshot: Snapshot
  /** What is written into the file. */
  text: string
}

/**
 * The file for the household as it is at `input.now`. A file that would be too large covers fewer days, down to two;
 * after that each list is cut and says how many it left out; and at last the file ends earlier.
 */
export function buildSnapshot(input: SnapshotInput): BuiltSnapshot {
  const { now, timezone, events, partial } = input
  const { zone, today } = todayAt(now, timezone)
  const endOfDay = (days: number) => dayStart(addDaysTo(today, days), zone)

  const say = entries(input)
  const drafts: Draft[] = []
  for (let at = now; at < endOfDay(SNAPSHOT_DAYS); ) {
    const agenda = buildAgenda(events, at, zone)
    drafts.push(draft(agenda, at, today, partial, say))
    at = agenda.changesAt
  }
  const states = settle(drafts)
  const chores = choreDays(input, zone, today)

  const assemble = (until: number, cap: number) => {
    const snapshot: Snapshot = {
      version: SNAPSHOT_VERSION,
      builtAt: seconds(now),
      until,
      ...number(states, until, cap, partial),
      chores: chores.filter((c) => c.from < until),
    }
    const text = JSON.stringify(snapshot)
    const fits = snapshot.states.length <= MAX_STATES && snapshot.events.length <= MAX_EVENTS && utf8Bytes(text) <= SNAPSHOT_MAX_BYTES
    return { snapshot, text, fits }
  }
  const built = ({ snapshot, text }: BuiltSnapshot): BuiltSnapshot => ({ snapshot, text })

  for (let days = SNAPSHOT_DAYS; days >= MIN_DAYS; days--) {
    const whole = assemble(seconds(endOfDay(days)), Infinity)
    if (whole.fits) return built(whole)
  }
  const shortest = seconds(endOfDay(MIN_DAYS))
  for (const cap of LIST_CAPS) {
    const cut = assemble(shortest, cap)
    if (cut.fits) return built(cut)
  }
  // Only the cards are left and it is still too much: the file ends at the last state that fits, and from then on the
  // widget asks to open OpenSlate.
  const within = states.filter((s) => s.from < shortest)
  let low = 1
  let high = within.length - 1
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (assemble(within[middle].from, 0).fits) low = middle
    else high = middle - 1
  }
  return built(assemble(within[low]?.from ?? shortest, 0))
}
