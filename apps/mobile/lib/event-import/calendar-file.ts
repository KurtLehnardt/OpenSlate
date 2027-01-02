/**
 * A calendar file (.ics) as rows for the review of the event import (#185). Pure. The file is read by the parser of the
 * subscribed calendars (lib/external-calendar/ics), so zones, odd rules and limits are handled in one place.
 *
 * A series becomes one repeating event only when OpenSlate would show it on the same days as the file does, and this is
 * tried out, not assumed: a rule with listed dates, or one that another time zone moves to other hours or days, cannot be
 * saved as one event. Its days are then shown one by one, in the room that the other events leave.
 *
 * Nothing is left out in silence: the notes say how many events of the file are not shown, and where a series was cut.
 */
import type { EventRecord } from '../db/rows'
import { formatRepeatDate } from '../event-repeat'
import { canExpandRule, expandFeedWithin, type IcsOccurrence } from '../external-calendar/ics/expand'
import { looksLikeCalendar, parseCalendar, type IcsTime, type ParsedCalendar, type RawEvent } from '../external-calendar/ics/parse'
import { endsLikeCalendar } from '../external-calendar/ics/refresh'
import { expandEventRows, shiftWallClock, wallClockDiffMs } from '../recurrence'
import { parseWallClock, toWallClock } from '../wallclock'
import { addDays } from './dates'
import { MAX_CANDIDATES } from './parse'
import { DEFAULT_DURATION_MINUTES, type ReviewItem, type ReviewValues } from './review'

/** Of a series that is shown day by day and does not end within a year: this many of its days. */
export const MAX_SINGLE_DAYS = 60
/** How far a series is compared with what OpenSlate would show. */
const COMPARED_DAYS = 400
/** How far is looked for a day after that: some rules repeat every few years. */
const LATER_DAYS = 3660
/** A file with hundreds of daily series must not hold the screen. The single events do not count, they are quick. */
const MAX_MS = 2000
/** So many cut series are named in the note. Each one also has a word at its last row. */
const MAX_NAMED = 3
const MAX_NAME_CHARS = 30

export const NOT_A_CALENDAR = 'This is not a calendar file.'
export const NO_CALENDAR_EVENTS = 'There are no events in this calendar file.'
export const CALENDAR_CANCELS = 'This file cancels events. If they are on your calendar, delete them there.'
export const CALENDAR_UNREADABLE = 'This calendar file could not be read.'
export const CALENDAR_CUT_OFF = 'The end of this file is missing, so events may be missing too.'
export const SHOWN_DAY_BY_DAY = 'Some repeating events are shown day by day.'
export const SHOWN_FROM_TODAY = 'Some repeating events are shown day by day, from today on.'
export const LAST_DAY_SHOWN = 'This is the last day shown. The file has more.'
export const ZONE_UNKNOWN = 'Check the time. The file names a time zone that OpenSlate does not know.'

export type CalendarFile = { kind: 'events'; items: ReviewItem[]; days: string[]; notes: string[] } | { kind: 'nothing'; message: string }

const LONG_RULE = /(?:^|;)FREQ=(?:DAILY|WEEKLY|MONTHLY|YEARLY)(?:;|$)/i
const count = (n: number) => new Intl.NumberFormat('en-US').format(n)
const dayOf = (wall: string) => wall.slice(0, 10)
const midnight = (day: string) => `${day}T00:00:00`

/** The time that the series of one file may take together. */
interface Clock {
  now(): number
  left(): number
  late(): boolean
}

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

/**
 * The rule with its end as OpenSlate keeps it: UNTIL is a wall clock here, and an instant or a day in the file. The event
 * form and the calendars of the device know only the day of it. So it is always the end of the last day on which the series
 * can begin: the day before, when UNTIL comes earlier in the day than the event. Null: it cannot be read.
 */
function ruleHere(ev: RawEvent, tz: string): string | null {
  const parts = (ev.rrule ?? '').split(';').map((part) => part.trim()).filter(Boolean)
  const until = parts.find((part) => /^UNTIL=/i.test(part))
  if (!until) return `RRULE:${parts.join(';')}`
  const m = /^UNTIL=(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z?))?$/i.exec(until)
  if (!m) return null
  const date = `${m[1]}-${m[2]}-${m[3]}`
  const allDay = ev.start.kind === 'date'
  let end: string
  if (m[4] === undefined) {
    // A day without a time is a whole day where the event is.
    end = allDay ? `${date}T23:59:59` : wallOf({ ...ev.start, date, time: '23:59:59' }, tz)
  } else {
    end = wallOf({ ...ev.start, kind: m[7] ? 'utc' : allDay ? 'floating' : ev.start.kind, date, time: `${m[4]}:${m[5]}:${m[6]}` }, tz)
  }
  // With several times in a day the exact end counts.
  if (!parts.some((part) => /^BY(?:HOUR|MINUTE|SECOND)=/i.test(part))) {
    const early = !allDay && end.slice(11) < wallOf(ev.start, tz).slice(11)
    end = `${early ? addDays(dayOf(end), -1) : dayOf(end)}T23:59:59`
  }
  return `RRULE:${parts.map((part) => (part === until ? `UNTIL=${end.replace(/[-:]/g, '')}Z` : part)).join(';')}`
}

interface Series {
  ev: RawEvent
  /** The moved, changed and cancelled days of it. */
  changes: readonly RawEvent[]
}

/** The days of a series in the file, without those that were moved or cancelled. */
function daysInFile({ ev, changes }: Series, from: string, days: number, feed: ParsedCalendar, tz: string, clock: Clock): IcsOccurrence[] {
  // A cancelled change still takes its day out of the series. The changes that stand are rows of their own.
  const only = { ...feed, events: [ev, ...changes.map((change) => ({ ...change, status: 'CANCELLED' }))] }
  const range = { start: parseWallClock(midnight(from), tz), end: parseWallClock(midnight(addDays(from, days)), tz) }
  const { occurrences } = expandFeedWithin(only, range, { floatingZone: tz, budgetMs: clock.left(), now: clock.now })
  return occurrences.filter((o) => o.start >= range.start)
}
const startHere = (o: IcsOccurrence, tz: string) => (o.allDay ? midnight(dayOf(toWallClock(o.start, tz))) : toWallClock(o.start, tz))

/** When OpenSlate would show a series, from `from` to before `to`. Null: the rule takes too long. */
function startsHere(values: ReviewValues, from: string, to: string, clock: Clock): string[] | null {
  const { start_time, recurrence_rule, exdates = [] } = values
  if (!canExpandRule(recurrence_rule!, start_time, from, to, clock.late)) return null
  const row = { id: 'x', recurrence_parent_id: null, original_start: null, start_time, end_time: null, recurrence_rule, exdates } as unknown as EventRecord
  return expandEventRows([row], from, to)
    .map((o) => o.start_time)
    .filter((start) => start >= from)
}

/**
 * The same series from the first day on which it is really shown: the first ones can be left out or moved, and some files
 * begin on a day that the rule does not have. The check for duplicates looks at that day, and a calendar of the device
 * would show the first day in any case.
 */
function fromFirstDay(values: ReviewValues, clock: Clock): ReviewValues | null {
  const { start_time, end_time, recurrence_rule, exdates = [] } = values
  for (const days of [40, COMPARED_DAYS, LATER_DAYS]) {
    const starts = startsHere(values, start_time, midnight(addDays(dayOf(start_time), days)), clock)
    if (!starts) return null
    const [first] = starts
    if (first === undefined) continue
    if (first === start_time) return values
    // COUNT counts the days that are left out too.
    const before = startsHere({ ...values, exdates: [] }, start_time, first, clock)?.length ?? 0
    const later = exdates.filter((day) => day > first)
    return {
      ...values,
      start_time: first,
      end_time: end_time && shiftWallClock(end_time, wallClockDiffMs(first, start_time)),
      recurrence_rule: recurrence_rule!.replace(/COUNT=(\d+)/i, (_, n: string) => `COUNT=${Number(n) - before}`),
      exdates: later.length > 0 ? later : undefined,
    }
  }
  return null
}

/** The whole series as one event, or null when OpenSlate would show it on other days than the file. */
function asOneEvent({ ev, changes }: Series, inFile: readonly IcsOccurrence[], from: string, tz: string, clock: Clock): ReviewValues | null {
  if (!ev.rrule || ev.rdates.length > 0 || !LONG_RULE.test(ev.rrule)) return null
  const recurrence_rule = ruleHere(ev, tz)
  if (!recurrence_rule) return null
  const out = new Set<string>()
  for (const [i, t] of [...ev.exdates, ...changes.map((change) => change.recurrenceId!)].entries()) {
    if (i % 200 === 0 && clock.late()) return null
    // Most files name the zone of the household, and then there is nothing to convert.
    out.add(t.kind === 'zoned' && t.zone === tz ? `${t.date}T${t.time}` : wallOf(t, tz))
  }
  const values = fromFirstDay({ ...words(ev), ...when(ev, tz), recurrence_rule, exdates: out.size > 0 ? [...out].sort() : undefined }, clock)
  if (!values) return null
  const here = startsHere(values, midnight(from), midnight(addDays(from, COMPARED_DAYS)), clock)
  const there = inFile.map((o) => startHere(o, tz))
  if (!here || here.length === 0 || here.join() !== there.join()) return null
  if (!values.exdates) delete values.exdates
  return values
}

/** One row for each day, as the file has them. */
function asSingleDays(ev: RawEvent, inFile: readonly IcsOccurrence[], tz: string): ReviewValues[] {
  return inFile.map((o) => {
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

/** One row of the review, before it has its place. */
interface Row {
  ev: RawEvent
  values: ReviewValues
  /** Where it stands among the events of the file. */
  at: string
  /** The last row of a series that was cut. */
  cut?: boolean
}
/** A series that has to be shown day by day. */
interface SplitSeries {
  ev: RawEvent
  at: string
  inFile: IcsOccurrence[]
  /** Its days before today are left out. */
  past: boolean
  /** It has days after those that were looked at. */
  goesOn: boolean
}

/** `today`: the day in the household, YYYY-MM-DD. Never throws. */
export function readCalendarFile(text: string, today: string, tz: string, now: () => number = Date.now): CalendarFile {
  if (!looksLikeCalendar(text)) return { kind: 'nothing', message: NOT_A_CALENDAR }
  const feed = parseCalendar(text)
  const changes = new Map<string, RawEvent[]>()
  for (const ev of feed.events) {
    if (!ev.recurrenceId) continue
    const mine = changes.get(ev.uid)
    if (mine) mine.push(ev)
    else changes.set(ev.uid, [ev])
  }
  const cancels = /^METHOD:CANCEL\s*$/im.test(text.slice(0, 4096))
  const all = feed.events.filter((ev) => !cancels && ev.status !== 'CANCELLED')
  if (all.length === 0) return { kind: 'nothing', message: feed.events.length > 0 ? CALENDAR_CANCELS : endsLikeCalendar(text) ? NO_CALENDAR_EVENTS : CALENDAR_UNREADABLE }

  // A file with more than fits shows what is not over yet, the next first. When everything is over, the newest.
  const many = all.length > MAX_CANDIDATES
  const ahead = many ? all.filter((ev) => mayBeAhead(ev, today)) : all
  const allOver = ahead.length === 0
  const pool = allOver ? all : ahead
  const order = (ev: RawEvent) => (many && !allOver && ev.start.date < today ? today : ev.start.date) + ev.start.time
  const sorted = pool.map((ev) => ({ ev, at: order(ev) })).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
  const fitting = <T>(list: T[]): T[] => (allOver ? list.slice(-MAX_CANDIDATES) : list.slice(0, MAX_CANDIDATES))
  const repeats = (ev: RawEvent) => !ev.recurrenceId && (ev.rrule !== null || ev.rdates.length > 0)

  // The single events first: they cost nothing, and no series may take their place.
  let rows: Row[] = []
  const unread = new Set<RawEvent>()
  for (const { ev, at } of fitting(sorted.filter(({ ev }) => !repeats(ev)))) {
    try {
      rows.push({ ev, at, values: { ...words(ev), ...when(ev, tz) } })
    } catch {
      unread.add(ev)
    }
  }

  const began = now()
  const clock: Clock = { now, left: () => Math.max(0, MAX_MS - (now() - began)), late: () => now() - began > MAX_MS }
  const split: SplitSeries[] = []
  for (const { ev, at } of fitting(sorted.filter(({ ev }) => repeats(ev)))) {
    if (clock.late() || (!allOver && rows.filter((row) => row.at <= at).length >= MAX_CANDIDATES)) break
    try {
      const series = { ev, changes: changes.get(ev.uid) ?? [] }
      const first = dayOf(wallOf(ev.start, tz))
      let from = first > today ? first : today
      let inFile = daysInFile(series, from, COMPARED_DAYS, feed, tz, clock)
      if (inFile.length === 0 && from !== first && !many) inFile = daysInFile(series, (from = first), COMPARED_DAYS, feed, tz, clock)
      const one = inFile.length > 0 ? asOneEvent(series, inFile, from, tz, clock) : null
      // What ran out of time half way is not known, and counts as not shown.
      if (clock.late()) break
      if (one) rows.push({ ev, at, values: one })
      else if (inFile.length > 0) {
        const after = addDays(from, COMPARED_DAYS)
        const goesOn = [COMPARED_DAYS, LATER_DAYS].some((days) => daysInFile(series, after, days, feed, tz, clock).length > 0)
        split.push({ ev, at, inFile, past: from > first, goesOn })
      }
    } catch {
      unread.add(ev)
    }
  }

  rows = fitting(rows.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)))
  // The days of the other series share what is left. The short ones first, because they leave room for the long ones.
  const cut: { title: string; last: string }[] = []
  let room = MAX_CANDIDATES - rows.length
  let past = false
  const byLength = [...split].sort((a, b) => a.inFile.length - b.inFile.length)
  for (const [i, { ev, at, inFile, past: begun, goesOn }] of byLength.entries()) {
    const share = Math.max(Math.floor(room / (byLength.length - i)), Math.min(1, room))
    const shown = asSingleDays(ev, inFile.slice(0, goesOn ? Math.min(share, MAX_SINGLE_DAYS) : share), tz)
    if (shown.length === 0) continue
    room -= shown.length
    past ||= begun
    const isCut = goesOn || shown.length < inFile.length
    rows.push(...shown.map((values, n) => ({ ev, at, values, cut: isCut && n === shown.length - 1 })))
    if (isCut) cut.push({ title: ev.title, last: dayOf(shown[shown.length - 1].start_time) })
  }
  if (rows.length === 0) return { kind: 'nothing', message: CALENDAR_UNREADABLE }

  const there = new Set(rows.map((row) => row.ev))
  const missing = all.filter((ev) => !there.has(ev) && !unread.has(ev)).length
  const are = missing === 1 ? 'is' : 'are'
  const notes: string[] = []
  if (many && missing > 0) {
    const which = allOver
      ? `They are all over. The last ${count(there.size)} are shown, ${count(missing)} ${are} not.`
      : pool.every((ev) => there.has(ev))
        ? `${count(missing)} ${are} over and not shown.`
        : `The next ${count(there.size)} are shown, ${count(missing)} ${are} not.`
    notes.push(`This file has ${count(all.length)} events. ${which}`)
  } else if (missing > 0) notes.push(`${count(missing)} of ${count(all.length)} events ${are} not shown.`)
  if (split.some(({ ev }) => there.has(ev))) notes.push(past ? SHOWN_FROM_TODAY : SHOWN_DAY_BY_DAY)
  if (cut.length > 0) {
    const name = (title: string) => (title.length > MAX_NAME_CHARS ? `${title.slice(0, MAX_NAME_CHARS).trimEnd()}...` : title)
    const named = cut.slice(0, MAX_NAMED).map(({ title, last }) => `${name(title)} after ${formatRepeatDate(last)}`)
    notes.push(`Not shown: ${[...named, ...(cut.length > MAX_NAMED ? [`later days of ${cut.length - MAX_NAMED} more`] : [])].join('; ')}.`)
  }
  if (!endsLikeCalendar(text)) notes.push(CALENDAR_CUT_OFF)
  const bad = feed.skipped + unread.size
  if (bad > 0) notes.push(`${count(bad)} ${bad === 1 ? 'event' : 'events'} could not be read.`)

  const items = rows
    .sort((a, b) => (a.values.start_time < b.values.start_time ? -1 : a.values.start_time > b.values.start_time ? 1 : 0))
    .map(({ values, ev, cut: last }, i): ReviewItem => {
      const odd = [ev.start, ev.end].some((t) => t?.kind === 'zoned' && !t.zone)
      return {
        id: `calendar-${i}`,
        values,
        checked: true,
        duplicate: false,
        userChecked: false,
        warnings: [...(odd ? [ZONE_UNKNOWN] : []), ...(last ? [LAST_DAY_SHOWN] : [])],
        source: ev.title,
      }
    })
  return { kind: 'events', items, days: [...new Set(items.map((item) => dayOf(item.values.start_time)))].sort(), notes }
}
