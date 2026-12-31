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
import { endOf } from '../past-events'
import { usableZone } from '../taskDay'
import { addDaysTo, agendaRange, buildAgenda, NEXT_DAYS, type Agenda, type AllDayEvent } from '../today/agenda'
import { choreColumns, choreRows, choreWallHref, NO_CHORES_TODAY } from '../today/chores'
import { calmText, cardSentence, dayHeading, dayOfText, rowSentence, rowTime, rowWhen, untilText, UNREAD_WORDS, type FormatHHmm, type WordedEvent } from '../today/words'
import { isWallClock, parseWallClock, toWallClock } from '../wallclock'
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

/** `make`, asked once for each key. */
function remembered<K, V>(make: (key: K) => V): (key: K) => V {
  const known = new Map<K, V>()
  return (key) => {
    let value = known.get(key)
    if (value === undefined) {
      value = make(key)
      known.set(key, value)
    }
    return value
  }
}

/** An event as the agenda is given it: its end worked out once. */
interface Item {
  id: string
  /** As it was given, so that events sort as on the Today screen. */
  title: string
  /** As it is shown. */
  shown: string
  /** The people it is for, as they are shown. */
  names: string[]
  start_time: string
  end_time: string
  all_day: boolean
  source: CalendarEventData & { external?: unknown }
  /** Which of the caller's events this is. */
  n: number
}

/**
 * The events that the agenda of a day can show: those that are on that day, and those of the next day on which any
 * starts. So the work for a day does not grow with what the feeds hold for other days. An event that cannot be read is
 * left out.
 */
function eventsByDay(events: readonly CalendarEventData[], zone: string): (day: string) => Item[] {
  const startDay = (i: number) => events[i].start_time.slice(0, 10)
  const readable = events.flatMap((event, i) => (isWallClock(event?.start_time) ? [i] : []))
  const starting = new Map<string, number[]>()
  for (const i of readable) {
    const day = starting.get(startDay(i))
    if (day) day.push(i)
    else starting.set(startDay(i), [i])
  }
  /** The last day it can be on, without working out an end: one without a later end lasts an hour (endOf). */
  const reaches = (i: number) => {
    const { start_time, end_time, all_day } = events[i]
    if (end_time && end_time > start_time) return end_time.slice(0, 10)
    return all_day ? startDay(i) : addDaysTo(startDay(i), 1)
  }
  const item = remembered((i: number): Item | null => {
    const source = events[i]
    try {
      const end = endOf(source, zone)
      if (end === null) return null
      const names = (source.assignees ?? []).map((m) => clip(m.name))
      return { id: source.id, title: source.title, shown: clip(source.title), names, start_time: source.start_time, end_time: end, all_day: !!source.all_day, source, n: i }
    } catch {
      return null
    }
  })
  const items = (list: readonly number[]) => list.flatMap((i) => item(i) ?? [])

  return remembered((day: string) => {
    const on = items(readable.filter((i) => startDay(i) <= day && reaches(i) >= day))
    for (let ahead = 1; ahead <= NEXT_DAYS; ahead++) {
      const next = items(starting.get(addDaysTo(day, ahead)) ?? [])
      if (next.length > 0) return [...on, ...next]
    }
    return on
  })
}

/** What one event says, in each of the places it can stand. Each line is made once for an event, a place and a day. */
function lines({ palette, routeFor }: SnapshotInput, format: FormatHHmm) {
  /** Only what may be said on a Home Screen: no place, no notes, no name of a calendar (section 2.3). */
  const worded = remembered((item: Item): WordedEvent => {
    return {
      id: item.id,
      title: item.shown,
      start_time: item.start_time,
      // As it was given: an event without an end is not said to have one.
      end_time: item.source.end_time,
      assignees: item.names.map((name) => ({ name })),
      members: item.names.length > 0 ? { name: joinNames(item.names) } : null,
    }
  })

  const url = remembered(({ source }: Item): string | null => {
    let path: string | null
    try {
      path = isExternalCalendarEvent(source) ? routeFor(source.external) : `/event/${encodeURIComponent(source.id)}`
    } catch {
      return null
    }
    const link = path ? `skylite://${path}` : null
    return link && routerCanRead(link) ? link : null
  })
  const color = remembered(({ source }: Item) => hexOrNull(resolveEventColor(source, '', palette)))

  const made = new Map<Item, Map<string, SnapshotEvent>>()
  const once = (item: Item, place: string, day: string, words: () => Pick<SnapshotEvent, 'lead' | 'time' | 'say'>): SnapshotEvent => {
    let of = made.get(item)
    if (!of) made.set(item, (of = new Map()))
    const key = `${place} ${day}`
    let line = of.get(key)
    if (!line) {
      line = { title: item.shown, ...words(), color: color(item), link: url(item) ?? dayLink(day) }
      of.set(key, line)
    }
    return line
  }

  return {
    /** Still to come, today or on a later day. */
    coming(item: Item, allDay: boolean, day: string): SnapshotEvent {
      return once(item, allDay ? 'days' : 'coming', day, () => {
        const words = worded(item)
        const when = rowWhen(words, allDay, format)
        return { lead: rowTime(words, allDay, format), time: when, say: rowSentence(words, when) }
      })
    },
    on(item: Item, today: string): SnapshotEvent {
      return once(item, 'on', today, () => {
        const words = worded(item)
        const until = untilText(words, today, format)
        return { lead: NOW_LEAD, time: until, say: `${NOW_LABEL}, ${until}: ${cardSentence({ kind: 'now', event: words }, format)}` }
      })
    },
    allDay({ event, day, days }: AllDayEvent<Item>, today: string): SnapshotEvent {
      return once(event, 'allDay', today, () => {
        const detail = dayOfText(day, days)
        return {
          lead: ALL_DAY,
          time: detail ? capitalised(detail) : ALL_DAY,
          say: rowSentence(worded(event), detail ? `${ALL_DAY}, ${detail}` : ALL_DAY),
        }
      })
    },
  }
}

/** A state before its lines are made. */
interface Walked {
  from: number
  agenda: Agenda<Item>
  /** Which events it shows where: two states with the same say the same. */
  shows: string
}

function shows({ today, card, allDay, running, later, days }: Agenda<Item>): string {
  const n = (item: Item) => item.n
  const next = days[0]
  return JSON.stringify([
    today,
    card.kind,
    'event' in card ? card.event.n : null,
    allDay.map((e) => e.event.n),
    running.map(n),
    later.map(n),
    next && [next.key, next.events.length, next.events.slice(0, AFTER_EVENTS).map((e) => e.event.n)],
  ])
}

/**
 * The states from `now` on, walked as far as it is asked. States closer together than five minutes become one: the last
 * of them, at the time of the first. The first state is what is true when the file is written, and nothing is joined to
 * it; a midnight begins a new day and is never moved. A state that then says what the one before it says is left out.
 */
function timeline(eventsOf: (day: string) => Item[], now: number, zone: string, instantOf: (wall: string) => number) {
  const states: Walked[] = []
  let at = now
  let group: Pick<Walked, 'from' | 'agenda'> | null = null
  const close = () => {
    if (!group) return
    const said = shows(group.agenda)
    if (states[states.length - 1]?.shows !== said) states.push({ ...group, shows: said })
    group = null
  }
  return {
    states,
    /** Walks to the midnight `end`, or until there are more states than any file holds. */
    walkTo(end: number): void {
      while (at < end && states.length <= MAX_STATES) {
        const agenda = buildAgenda(eventsOf(toWallClock(new Date(at), zone).slice(0, 10)), at, zone, instantOf)
        const from = seconds(at)
        if (group && states.length > 0 && group.agenda.today === agenda.today && from - group.from < CLOSEST_STATES_S) group.agenda = agenda
        else {
          close()
          group = { from, agenda }
        }
        at = agenda.changesAt
      }
      close()
    },
  }
}

/** A state as the file has it, each list cut to `cap` events; `number` gives a line its place in `events`. */
function stateOf({ from, agenda }: Walked, cap: number, say: ReturnType<typeof lines>, number: (line: SnapshotEvent) => number, builtDay: string, partial: boolean): SnapshotState {
  const { today, card, allDay, running, later } = agenda
  const next = agenda.days[0]
  /** Without a time left today the card shows the first all-day event, also when the list is cut to nothing. */
  const onCard = card.kind === 'empty' && allDay.length > 0
  const shownCard: SnapshotCard =
    card.kind === 'next'
      ? { kind: 'next', label: NEXT_LABEL, event: number(say.coming(card.event, false, today)), text: null }
      : card.kind === 'now'
        ? { kind: 'now', label: NOW_LABEL, event: number(say.on(card.event, today)), text: null }
        : {
            kind: card.kind,
            label: onCard ? TODAY_LABEL : null,
            event: onCard ? number(say.allDay(allDay[0], today)) : null,
            text: partial ? null : calmText(card.kind, allDay.length > 0),
          }
  const left = (list: readonly unknown[]) => Math.max(0, list.length - cap)
  return {
    from,
    day: dayKeyForms(today)[0],
    dayLink: dayLink(today),
    note: today === builtDay ? null : asOfDay(builtDay),
    unread: partial ? UNREAD_WORDS.some : null,
    card: shownCard,
    allDay: allDay.slice(0, cap).map((e) => number(say.allDay(e, today))),
    running: running.slice(0, cap).map((e) => number(say.on(e, today))),
    later: later.slice(0, cap).map((e) => number(say.coming(e, false, today))),
    more: left(allDay) - (onCard && cap === 0 ? 1 : 0) + left(running) + left(later),
    after: next
      ? {
          day: dayHeading(next.key, today),
          dayLink: dayLink(next.key),
          events: next.events.slice(0, Math.min(cap, AFTER_EVENTS)).map((e) => number(say.coming(e.event, e.allDay, next.key))),
          more: next.events.length - Math.min(cap, AFTER_EVENTS, next.events.length),
        }
      : null,
  }
}

/** The chores of one day of the file: today as they are, a later day at its start, as if nobody ticked until then. */
function choresOf({ now, tasks, members }: SnapshotInput, zone: string, today: string, i: number, at: number, format: FormatHHmm): SnapshotChores {
  const { shown, hidden } = choreRows(choreColumns(tasks, members, zone, addDaysTo(today, i), new Date(at)))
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
}

/** Whether a file of these sizes may be written. */
export function fitsLimits(states: number, events: number, bytes: number): boolean {
  return states <= MAX_STATES && events <= MAX_EVENTS && bytes <= SNAPSHOT_MAX_BYTES
}

export interface BuiltSnapshot {
  snapshot: Snapshot
  /** What is written into the file. */
  text: string
}

/**
 * The file for the household as it is at `input.now`. It is built day by day until a limit is reached: a file that
 * would be too large covers fewer days, down to two; after that each list is cut and says how many it left out; and at
 * last the file ends earlier.
 */
export function buildSnapshot(input: SnapshotInput): BuiltSnapshot {
  const { now, timezone, partial } = input
  const { zone, today } = todayAt(now, timezone)
  // Turning a wall-clock time into an instant or into words is what costs on a device: each is done once.
  const format = remembered(input.format)
  const instantOf = remembered((wall: string) => parseWallClock(wall, zone).getTime())
  const endOfDay = (days: number) => instantOf(`${addDaysTo(today, days)}T00:00:00`)

  const say = lines(input, format)
  const walk = timeline(eventsByDay(input.events, zone), now, zone, instantOf)
  const chores = remembered((i: number) => choresOf(input, zone, today, i, i === 0 ? now : endOfDay(i), format))
  const textOf = remembered((line: SnapshotEvent) => JSON.stringify(line))

  /** The file up to `until` with lists of at most `cap`, or null when it is over a limit. */
  const assemble = (until: number, cap: number): BuiltSnapshot | null => {
    const events: SnapshotEvent[] = []
    const numbers = new Map<string, number>()
    const number = (line: SnapshotEvent): number => {
      const key = textOf(line)
      let i = numbers.get(key)
      if (i === undefined) {
        i = events.push(line) - 1
        numbers.set(key, i)
      }
      return i
    }
    const states: SnapshotState[] = []
    for (const walked of walk.states) {
      if (walked.from >= until) break
      states.push(stateOf(walked, cap, say, number, today, partial))
      if (!fitsLimits(states.length, events.length, 0)) return null
    }
    const days: SnapshotChores[] = []
    for (let i = 0; i < SNAPSHOT_DAYS && (i === 0 || seconds(endOfDay(i)) < until); i++) days.push(chores(i))
    const snapshot: Snapshot = { version: SNAPSHOT_VERSION, builtAt: seconds(now), until, events, states, chores: days }
    const text = JSON.stringify(snapshot)
    return fitsLimits(states.length, events.length, utf8Bytes(text)) ? { snapshot, text } : null
  }

  // Each day adds to the file, so the first number of days that does not fit ends the search.
  walk.walkTo(endOfDay(MIN_DAYS))
  let built: BuiltSnapshot | null = null
  for (let days = MIN_DAYS; days <= SNAPSHOT_DAYS; days++) {
    walk.walkTo(endOfDay(days))
    const longer = assemble(seconds(endOfDay(days)), Infinity)
    if (!longer) break
    built = longer
  }
  if (built) return built

  const shortest = seconds(endOfDay(MIN_DAYS))
  for (const cap of LIST_CAPS) {
    const cut = assemble(shortest, cap)
    if (cut) return cut
  }
  // Only the cards are left and it is still too much: the file ends at the last state that fits, and from then on the
  // widget asks to open OpenSlate.
  const within = walk.states.filter((s) => s.from < shortest)
  let low = 1
  let high = within.length - 1
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (assemble(within[middle].from, 0)) low = middle
    else high = middle - 1
  }
  return assemble(within[low]?.from ?? shortest, 0)!
}
