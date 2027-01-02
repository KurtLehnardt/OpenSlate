/**
 * A calendar file (.ics) as rows for the review of the event import (#185). Pure. The file is read by the parser of the
 * subscribed calendars (lib/external-calendar/ics), so zones, odd rules and limits are handled in one place.
 *
 * A series becomes one repeating event only when OpenSlate would show it on the same days as the file does, and this is
 * tried out, not assumed: a rule with listed dates, or one that another time zone moves to other hours or days, cannot be
 * saved as one event. Its days are then shown one by one.
 */
import type { EventRecord } from '../db/rows'
import { expandFeedWithin, type IcsOccurrence } from '../external-calendar/ics/expand'
import { looksLikeCalendar, parseCalendar, type IcsTime, type ParsedCalendar, type RawEvent } from '../external-calendar/ics/parse'
import { endsLikeCalendar } from '../external-calendar/ics/refresh'
import { expandEventRows, shiftWallClock } from '../recurrence'
import { parseWallClock, toWallClock } from '../wallclock'
import { addDays } from './dates'
import { MAX_CANDIDATES } from './parse'
import { DEFAULT_DURATION_MINUTES, type ReviewItem, type ReviewValues } from './review'

/** Of a series that cannot be one event: this many of its days, within a year. */
export const MAX_SINGLE_DAYS = 60
/** How far a series is compared with what OpenSlate would show. */
const COMPARED_DAYS = 400
/** A file with hundreds of daily series must not hold the screen. */
const MAX_MS = 4000

export const NOT_A_CALENDAR = 'This is not a calendar file.'
export const NO_CALENDAR_EVENTS = 'There are no events in this calendar file.'
export const CALENDAR_CANCELS = 'This file cancels events. If they are on your calendar, delete them there.'
export const CALENDAR_UNREADABLE = 'This calendar file could not be read.'
export const CALENDAR_CUT_OFF = 'The end of this file is missing, so events may be missing too.'
export const SHOWN_DAY_BY_DAY = 'Some repeating events are shown day by day, for up to a year.'
export const ZONE_UNKNOWN = 'Check the time. The file names a time zone that OpenSlate does not know.'

export type CalendarFile = { kind: 'events'; items: ReviewItem[]; days: string[]; notes: string[] } | { kind: 'nothing'; message: string }

const LONG_RULE = /(?:^|;)FREQ=(?:DAILY|WEEKLY|MONTHLY|YEARLY)(?:;|$)/i
const count = (n: number) => new Intl.NumberFormat('en-US').format(n)
const dayOf = (wall: string) => wall.slice(0, 10)
const midnight = (day: string) => `${day}T00:00:00`

/** An instant, or a wall clock that is meant where the household is. */
function instantOf(t: IcsTime, tz: string): Date {
  const wall = `${t.date}T${t.time}`
  return t.kind === 'utc' ? new Date(`${wall}Z`) : parseWallClock(wall, (t.kind === 'zoned' && t.zone) || tz)
}
function wallOf(t: IcsTime, tz: string): string {
  if (t.kind === 'utc' || (t.kind === 'zoned' && t.zone)) return toWallClock(instantOf(t, tz), tz)
  return `${t.date}T${t.time}`
}

/** When the event is, on the clock of the household. */
function when(ev: RawEvent, tz: string): Pick<ReviewValues, 'start_time' | 'end_time' | 'all_day'> {
  const start = wallOf(ev.start, tz)
  if (ev.start.kind === 'date') {
    // The file names the day after the last one.
    const last = ev.end ? addDays(ev.end.date, -1) : addDays(ev.start.date, Math.max(1, Math.ceil((ev.durationMs ?? 0) / 86_400_000)) - 1)
    return { start_time: start, end_time: `${last > ev.start.date ? last : ev.start.date}T23:59:59`, all_day: true }
  }
  const end = ev.end ? wallOf(ev.end, tz) : ev.durationMs !== null ? shiftWallClock(start, ev.durationMs) : start
  return { start_time: start, end_time: end > start ? end : shiftWallClock(start, DEFAULT_DURATION_MINUTES * 60_000), all_day: false }
}

const words = (ev: RawEvent) => ({ title: ev.title, location: ev.location, description: ev.notes })

/** UNTIL is an instant in the file, and a wall clock in OpenSlate (lib/recurrence.ts). Null: it cannot be read. */
function ruleHere(ev: RawEvent, tz: string): string | null {
  const parts = (ev.rrule ?? '').split(';').map((part) => part.trim()).filter(Boolean)
  const until = parts.find((part) => /^UNTIL=/i.test(part))
  if (!until) return `RRULE:${parts.join(';')}`
  const m = /^UNTIL=(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z?))?$/i.exec(until)
  if (!m) return null
  const date = `${m[1]}-${m[2]}-${m[3]}`
  const last =
    m[4] === undefined || ev.start.kind === 'date' ? `${date}T23:59:59` : wallOf({ ...ev.start, kind: m[7] ? 'utc' : ev.start.kind, date, time: `${m[4]}:${m[5]}:${m[6]}` }, tz)
  return `RRULE:${parts.map((part) => (part === until ? `UNTIL=${last.replace(/[-:]/g, '')}Z` : part)).join(';')}`
}

interface Series {
  ev: RawEvent
  /** The moved, changed and cancelled days of it. */
  changes: readonly RawEvent[]
}

/** The days of a series in the file, without those that were moved or cancelled. */
function daysInFile({ ev, changes }: Series, from: string, days: number, feed: ParsedCalendar, tz: string): IcsOccurrence[] {
  // A cancelled change still takes its day out of the series. The changes that stand are rows of their own.
  const only = { ...feed, events: [ev, ...changes.map((change) => ({ ...change, status: 'CANCELLED' }))] }
  const range = { start: parseWallClock(midnight(from), tz), end: parseWallClock(midnight(addDays(from, days)), tz) }
  const { occurrences } = expandFeedWithin(only, range, { floatingZone: tz })
  return occurrences.filter((o) => o.start >= range.start)
}
const startHere = (o: IcsOccurrence, tz: string) => (o.allDay ? midnight(dayOf(toWallClock(o.start, tz))) : toWallClock(o.start, tz))

/** The whole series as one event, or null when OpenSlate would show it on other days than the file. */
function asOneEvent(series: Series, inFile: readonly IcsOccurrence[], from: string, tz: string): ReviewValues | null {
  const { ev, changes } = series
  if (!ev.rrule || ev.rdates.length > 0 || !LONG_RULE.test(ev.rrule)) return null
  const recurrence_rule = ruleHere(ev, tz)
  if (!recurrence_rule) return null
  const out = [...ev.exdates, ...changes.map((change) => change.recurrenceId!)]
  const exdates = [...new Set(out.map((t) => wallOf(t, tz)))].sort()
  const values: ReviewValues = { ...words(ev), ...when(ev, tz), recurrence_rule, ...(exdates.length > 0 ? { exdates } : {}) }
  const row = { id: 'x', recurrence_parent_id: null, original_start: null, ...values, exdates } as unknown as EventRecord
  const here = expandEventRows([row], midnight(from), midnight(addDays(from, COMPARED_DAYS)))
    .map((o) => o.start_time)
    .filter((start) => start >= midnight(from))
  const there = inFile.map((o) => startHere(o, tz))
  return here.length > 0 && here.join() === there.join() ? values : null
}

/** One row for each day, as the file has them. */
function asSingleDays({ ev }: Series, inFile: readonly IcsOccurrence[], tz: string): ReviewValues[] {
  return inFile.slice(0, MAX_SINGLE_DAYS).map((o) => {
    const start_time = startHere(o, tz)
    if (o.allDay) return { ...words(ev), start_time, end_time: `${addDays(dayOf(toWallClock(o.end, tz)), -1)}T23:59:59`, all_day: true }
    const end = toWallClock(o.end, tz)
    return { ...words(ev), start_time, end_time: end > start_time ? end : shiftWallClock(start_time, DEFAULT_DURATION_MINUTES * 60_000), all_day: false }
  })
}

/** Whether a day of the event can still come. Roughly: a day too many is looked at again later. */
function mayBeAhead(ev: RawEvent, today: string): boolean {
  const until = /(?:^|;)UNTIL=(\d{4})(\d{2})(\d{2})/i.exec(ev.rrule ?? '')
  if (ev.rdates.some((t) => t.date >= today)) return true
  if (ev.rrule) return !until || `${until[1]}-${until[2]}-${until[3]}` >= addDays(today, -1)
  return (ev.end?.date ?? ev.start.date) >= addDays(today, -1)
}

/** `today`: the day in the household, YYYY-MM-DD. Never throws. */
export function readCalendarFile(text: string, today: string, tz: string, now: () => number = Date.now): CalendarFile {
  if (!looksLikeCalendar(text)) return { kind: 'nothing', message: NOT_A_CALENDAR }
  const feed = parseCalendar(text)
  const changes = new Map<string, RawEvent[]>()
  for (const ev of feed.events) if (ev.recurrenceId) changes.set(ev.uid, [...(changes.get(ev.uid) ?? []), ev])
  const cancels = /^METHOD:CANCEL\s*$/im.test(text.slice(0, 4096))
  const all = feed.events.filter((ev) => !cancels && ev.status !== 'CANCELLED')
  if (all.length === 0) return { kind: 'nothing', message: feed.events.length > 0 ? CALENDAR_CANCELS : endsLikeCalendar(text) ? NO_CALENDAR_EVENTS : CALENDAR_UNREADABLE }

  // A file with more than fits shows what is not over yet, the next first.
  const many = all.length > MAX_CANDIDATES
  const ahead = many ? all.filter((ev) => mayBeAhead(ev, today)) : all
  const pool = ahead.length > 0 ? ahead : all
  const order = (ev: RawEvent) => (many && ahead.length > 0 && ev.start.date < today ? today : ev.start.date) + ev.start.time
  const sorted = pool.map((ev) => ({ ev, at: order(ev) })).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
  // Everything is over: the newest are the ones somebody may want.
  if (many && ahead.length === 0) sorted.splice(0, sorted.length - MAX_CANDIDATES)

  const rows: { values: ReviewValues; ev: RawEvent }[] = []
  let dayByDay = false
  let unread = feed.skipped
  let used = 0
  const began = now()
  for (const { ev } of sorted) {
    if (rows.length >= MAX_CANDIDATES || now() - began > MAX_MS) break
    used++
    try {
      if (ev.recurrenceId || (!ev.rrule && ev.rdates.length === 0)) {
        rows.push({ ev, values: { ...words(ev), ...when(ev, tz) } })
        continue
      }
      const series = { ev, changes: changes.get(ev.uid) ?? [] }
      const first = dayOf(wallOf(ev.start, tz))
      let from = first > today ? first : today
      let inFile = daysInFile(series, from, COMPARED_DAYS, feed, tz)
      if (inFile.length === 0 && from !== first && !many) inFile = daysInFile(series, (from = first), COMPARED_DAYS, feed, tz)
      const one = asOneEvent(series, inFile, from, tz)
      if (one) rows.push({ ev, values: one })
      else if (inFile.length > 0) {
        dayByDay = true
        for (const values of asSingleDays(series, inFile, tz)) rows.push({ ev, values })
      }
    } catch {
      unread++
    }
  }
  if (rows.length === 0) return { kind: 'nothing', message: CALENDAR_UNREADABLE }

  const shown = rows.slice(0, MAX_CANDIDATES)
  const left = used < sorted.length || rows.length > shown.length
  const notes: string[] = []
  if (many) {
    const which = ahead.length === 0 ? `They are all over. The last ${count(shown.length)} are shown.` : left ? `The next ${count(shown.length)} are shown.` : 'Those that are over are left out.'
    notes.push(`This file has ${count(all.length)} events. ${which}`)
  } else if (left) notes.push(`Only the first ${count(shown.length)} events are shown.`)
  if (dayByDay) notes.push(SHOWN_DAY_BY_DAY)
  if (!endsLikeCalendar(text)) notes.push(CALENDAR_CUT_OFF)
  if (unread > 0) notes.push(`${count(unread)} ${unread === 1 ? 'event' : 'events'} could not be read.`)

  const items = shown
    .sort((a, b) => (a.values.start_time < b.values.start_time ? -1 : a.values.start_time > b.values.start_time ? 1 : 0))
    .map(({ values, ev }, i): ReviewItem => {
      const odd = [ev.start, ev.end].some((t) => t?.kind === 'zoned' && !t.zone)
      return { id: `calendar-${i}`, values, checked: true, duplicate: false, userChecked: false, warnings: odd ? [ZONE_UNKNOWN] : [], source: ev.title }
    })
  return { kind: 'events', items, days: [...new Set(items.map((item) => dayOf(item.values.start_time)))].sort(), notes }
}
