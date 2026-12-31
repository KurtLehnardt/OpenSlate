/**
 * What the Today screen lists (docs/specs/today-screen.md 3.4): the household's day, sorted into all-day events,
 * running ones, the next one, later ones and the next seven days. Pure: events and a reading of the clock in, lists
 * out. "Running", "next" and "over" compare instants, so they are right across a clock change; days are compared as
 * the wall-clock strings they are stored in, so a long list costs next to nothing.
 */
import { endOf, type EventTimes } from '../past-events'
import { householdDayWindow, usableZone } from '../taskDay'
import { isWallClock, parseWallClock, toWallClock } from '../wallclock'

export interface AgendaEvent extends EventTimes {
  id: string
  title: string
}

/** An event that covers the whole household day. */
export interface AllDayEvent<E> {
  event: E
  /** Which of its days today is, from 1. */
  day: number
  days: number
}

/** The large card: the next event, the one that is on when nothing more starts, or a line that says so. */
export type AgendaCard<E> =
  | { kind: 'next'; event: E; /** Epoch ms. */ start: number }
  | { kind: 'now'; event: E }
  /** Everything of today is over. */
  | { kind: 'over' }
  /** Nothing with a time today. */
  | { kind: 'empty' }

export interface AgendaDay<E> {
  /** 'YYYY-MM-DD'. */
  key: string
  events: { event: E; allDay: boolean }[]
}

export interface Agenda<E> {
  /** The household's day, 'YYYY-MM-DD'. */
  today: string
  allDay: AllDayEvent<E>[]
  /** Running events, the one that ends first in front, without the one on the card. */
  running: E[]
  card: AgendaCard<E>
  /** Starts later today, without the one on the card. */
  later: E[]
  /** The next seven days, those with events only, each event under the day it starts on. */
  days: AgendaDay<E>[]
  /** How many of today's events are over. */
  earlier: number
  /** The next instant (epoch ms) at which the clock alone changes any of this; the household's midnight at the latest. */
  changesAt: number
}

/** Days after today that the agenda goes on for. */
export const NEXT_DAYS = 7

const DAY_MS = 86_400_000
const dayOf = (wall: string) => wall.slice(0, 10)
const midnight = (key: string) => `${key}T00:00:00`
const utcDay = (key: string) => Date.parse(`${key}T00:00:00Z`)

/** The day `n` days after `key`, by the calendar: a day of 23 or 25 hours counts as one. */
export function addDaysTo(key: string, n: number): string {
  return new Date(utcDay(key) + n * DAY_MS).toISOString().slice(0, 10)
}

/** What the screen reads: today and the next seven days, as wall-clock strings, the end exclusive. */
export function agendaRange(today: string): { start: string; end: string } {
  return { start: midnight(today), end: midnight(addDaysTo(today, NEXT_DAYS + 1)) }
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

interface Entry<E> {
  event: E
  start: string
  end: string
}

/** By start, then by end; the rest only so that the order never depends on how the events came in. */
const byStart = (a: Entry<AgendaEvent>, b: Entry<AgendaEvent>) =>
  compare(a.start, b.start) || compare(a.end, b.end) || compare(a.event.title, b.event.title) || compare(a.event.id, b.event.id)
const byEnd = (a: Entry<AgendaEvent>, b: Entry<AgendaEvent>) => compare(a.end, b.end) || byStart(a, b)

/** The last day an event is on: one that ends at midnight ends the day before. */
function lastDay({ event, start, end }: Entry<AgendaEvent>): string {
  const day = dayOf(end)
  return !event.all_day && end === midnight(day) && day > dayOf(start) ? addDaysTo(day, -1) : day
}

/** Whether an event leaves nothing of the day `key` free: an all-day one, or one from midnight to 23:59 or later. */
function coversDay({ event, start, end }: Entry<AgendaEvent>, key: string): boolean {
  return !!event.all_day || (start <= midnight(key) && end >= `${key}T23:59:00`)
}

/**
 * The agenda at `now` (epoch ms) in the household's zone. `events` is what the calendar shows (useCalendarEvents).
 * `instantOf`: for a caller that asks for many instants of one zone and remembers them (lib/widgets/snapshot.ts).
 */
export function buildAgenda<E extends AgendaEvent>(events: readonly E[], now: number, timezone: string, instantOf?: (wall: string) => number): Agenda<E> {
  const zone = usableZone(new Date(now), timezone)
  const today = dayOf(toWallClock(new Date(now), zone))
  const lastKey = addDaysTo(today, NEXT_DAYS)
  const at = instantOf ?? ((wall: string) => parseWallClock(wall, zone).getTime())

  const allDay: Entry<E>[] = []
  const running: Entry<E>[] = []
  const upcoming: Entry<E>[] = []
  const nextDays = new Map<string, Entry<E>[]>()
  let earlier = 0
  let changesAt = Date.parse(householdDayWindow(zone, new Date(now)).endIso)
  const wait = (instant: number) => {
    if (instant > now && instant < changesAt) changesAt = instant
  }

  for (const event of events) {
    const start = event.start_time
    const end = endOf(event, zone)
    if (end === null || !isWallClock(start)) continue
    const entry = { event, start, end }
    const startDay = dayOf(start)
    if (startDay > today) {
      if (startDay > lastKey) continue
      const day = nextDays.get(startDay)
      if (day) day.push(entry)
      else nextDays.set(startDay, [entry])
    } else if (lastDay(entry) < today) {
      continue
    } else if (coversDay(entry, today)) {
      allDay.push(entry)
    } else {
      // Only an edge that falls today is turned into an instant.
      const starts = startDay === today ? at(start) : -Infinity
      const ends = dayOf(end) === today ? at(end) : Infinity
      if (ends <= now) earlier += 1
      else if (starts <= now) running.push(entry)
      else upcoming.push(entry)
      wait(starts)
      wait(ends)
    }
  }

  running.sort(byEnd)
  upcoming.sort(byStart)
  const event = (entry: Entry<E>) => entry.event
  const next = upcoming.shift()
  const current = next ? undefined : running.shift()
  return {
    today,
    allDay: allDay.sort(byStart).map((e) => ({
      event: e.event,
      day: (utcDay(today) - utcDay(dayOf(e.start))) / DAY_MS + 1,
      days: (utcDay(lastDay(e)) - utcDay(dayOf(e.start))) / DAY_MS + 1,
    })),
    running: running.map(event),
    card: next
      ? { kind: 'next', event: next.event, start: at(next.start) }
      : current
        ? { kind: 'now', event: current.event }
        : { kind: earlier > 0 ? 'over' : 'empty' },
    later: upcoming.map(event),
    days: [...nextDays.keys()].sort().map((key) => {
      const entries = nextDays.get(key)!.sort(byStart).map((e) => ({ event: e.event, allDay: coversDay(e, key) }))
      return { key, events: [...entries.filter((e) => e.allDay), ...entries.filter((e) => !e.allDay)] }
    }),
    earlier,
    changesAt,
  }
}

/**
 * How many of the rows, from the first, end within `available`. `bottoms` are their lower edges. Half a point is
 * allowed for: the layout rounds each edge to the screen's pixels.
 */
export function fitRows(bottoms: readonly number[], available: number): number {
  const over = bottoms.findIndex((bottom) => bottom > available + 0.5)
  return over === -1 ? bottoms.length : over
}
