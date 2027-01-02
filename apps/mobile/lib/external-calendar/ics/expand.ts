/**
 * Turns a parsed feed into the occurrences that overlap a window.
 *
 * Recurrence is expanded on the event's own wall clock ("floating UTC": each
 * wall-clock time is read as if it were UTC, the RRULE is stepped on those
 * instants, and each result is converted to a real instant in the event's zone),
 * the same technique as lib/recurrence.ts. So a 09:00 weekly event stays at 09:00
 * on both sides of a daylight saving change. A series whose DTSTART is UTC steps
 * on UTC instants.
 *
 * Every series is capped (MAX_OCCURRENCES_PER_SERIES per window) so a hostile or
 * careless rule cannot hang the app. A rule that can never match (a 30th of
 * February), that is out of range, or that repeats every minute or second is
 * shown once, at its start, without being iterated; a rule that still needs more
 * than MAX_RULE_STEPS steps is stopped the same way.
 *
 * The cost of a window does not depend on the size of the feed. A feed is
 * prepared once (prepareFeed, cached per parsed copy): each event's wall clock is
 * read as if it were UTC, which needs no time zone arithmetic, and the events
 * that cannot recur are sorted by it. A window then reads only the events whose
 * wall clock lies within MARGIN_MS of it (no real offset is wider), and only those
 * pay for time zone conversion. A series whose first date is after the window,
 * or whose UNTIL is before it, is not expanded at all, and the dates of an
 * RDATE or EXDATE list are looked at by wall clock before any is converted.
 */
import { RRule } from 'rrule'
import { fastForwardSeries } from '../../recurrence'
import { parseWallClock, toWallClock } from '../../wallclock'
import type { IcsTime, ParsedCalendar, RawEvent } from './parse'
import { isKnownZone } from './zones'

export const MAX_OCCURRENCES_PER_SERIES = 2000
/** The most steps one rule may take from its (fast-forwarded) start to the end of the window; past that it is shown once. */
export const MAX_RULE_STEPS = 50_000
/** The default time one feed may spend expanding one window (checked between events). */
export const DEFAULT_BUDGET_MS = 1500
const DAY_MS = 86_400_000
/**
 * A wall clock read as UTC is at most this far from the real instant (zone
 * offsets run from -12:00 to +14:00, so 15 hours is safe), which lets a window
 * choose its candidates without converting anything.
 */
const MARGIN_MS = 15 * 3_600_000

export interface IcsOccurrence {
  /** `${uid}|${start ISO}`: unique within a feed. */
  id: string
  uid: string
  title: string
  notes: string | null
  location: string | null
  start: Date
  /** For an all-day event the midnight after its last day. */
  end: Date
  allDay: boolean
}

export interface ExpandOptions {
  /** The household zone: floating times are read in it. */
  floatingZone: string
  /** The zone all-day dates are read in (midnight to midnight). Default: floatingZone. */
  allDayZone?: string
  /** The time this call may spend before it stops and reports tooComplex (default DEFAULT_BUDGET_MS). */
  budgetMs?: number
  /** The clock for the budget, in ms (default Date.now); for tests. */
  now?: () => number
}

export interface ExpandResult {
  occurrences: IcsOccurrence[]
  /** True when the time budget ran out: the occurrences are those found so far. */
  tooComplex: boolean
}

interface Window {
  start: number
  end: number
}

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)
const diffDays = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY_MS)

class Zones {
  readonly floating: string
  readonly allDay: string
  constructor(floatingZone: string, allDayZone: string = floatingZone) {
    this.floating = isKnownZone(floatingZone) ? floatingZone : 'UTC'
    this.allDay = isKnownZone(allDayZone) ? allDayZone : this.floating
  }

  /** The zone a time is read in. */
  of(t: IcsTime): string {
    if (t.kind === 'utc') return 'UTC'
    if (t.kind === 'zoned') return t.zone ?? this.floating
    return t.kind === 'date' ? this.allDay : this.floating
  }

  /** Wall clock `YYYY-MM-DDTHH:MM:SS` in `zone` to an instant (ms); NaN when it cannot be placed. */
  instantOfWall(wall: string, zone: string): number {
    if (zone === 'UTC') return Date.parse(`${wall}Z`)
    try {
      return parseWallClock(wall, zone).getTime()
    } catch {
      return Number.NaN
    }
  }

  instant(t: IcsTime): number {
    return this.instantOfWall(`${t.date}T${t.time}`, this.of(t))
  }

  /** An instant as floating-UTC ms of the wall clock in `zone`. */
  floatOf(ms: number, zone: string): number {
    if (zone === 'UTC') return ms
    try {
      return Date.parse(`${toWallClock(new Date(ms), zone)}Z`)
    } catch {
      return ms
    }
  }
}

/** A series' slot: the key overrides and exclusions match on, and its start. */
interface Slot {
  key: string
  /** Instant of the start (all-day: local midnight). */
  start: number
  /** All-day only: the date. */
  date?: string
}

const slotKeyOfTime = (t: IcsTime, z: Zones): string => (t.kind === 'date' ? `d:${t.date}` : `t:${z.instant(t)}`)

function spanOf(ev: RawEvent, z: Zones): { allDay: boolean; days: number; ms: number } {
  if (ev.start.kind === 'date') {
    let days = 1
    if (ev.end) days = diffDays(ev.end.date, ev.start.date)
    else if (ev.durationMs !== null) days = Math.ceil(ev.durationMs / DAY_MS)
    return { allDay: true, days: days >= 1 ? days : 1, ms: 0 }
  }
  let ms = 0
  if (ev.end) ms = z.instant(ev.end) - z.instant(ev.start)
  else if (ev.durationMs !== null) ms = ev.durationMs
  return { allDay: false, days: 0, ms: Number.isFinite(ms) && ms > 0 ? ms : 0 }
}

function overlaps(start: number, end: number, w: Window): boolean {
  if (!(start < w.end)) return false
  return end > w.start || (end === start && start >= w.start)
}

function occurrenceOf(ev: RawEvent, slot: Slot, span: ReturnType<typeof spanOf>, z: Zones): IcsOccurrence | null {
  let start = slot.start
  let end: number
  if (span.allDay) end = z.instantOfWall(`${addDays(slot.date ?? ev.start.date, span.days)}T00:00:00`, z.allDay)
  else end = start + span.ms
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null
  if (end < start) end = start
  start = Math.trunc(start)
  return {
    id: `${ev.uid}|${new Date(start).toISOString()}`,
    uid: ev.uid,
    title: ev.title,
    notes: ev.notes,
    location: ev.location,
    start: new Date(start),
    end: new Date(end),
    allDay: span.allDay,
  }
}

function slotOfTime(t: IcsTime, z: Zones): Slot | null {
  const start = t.kind === 'date' ? z.instantOfWall(`${t.date}T00:00:00`, z.allDay) : z.instant(t)
  if (!Number.isFinite(start)) return null
  return { key: slotKeyOfTime(t, z), start, date: t.kind === 'date' ? t.date : undefined }
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))

const list = (v: unknown): number[] => (v === null || v === undefined ? [] : (Array.isArray(v) ? v : [v]).filter((x): x is number => typeof x === 'number'))
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

type RuleOptions = ReturnType<typeof RRule.parseString>

/** Throws when the rule can never match, has a value out of range, or repeats more often than hourly. */
function assertWorkableRule(rule: RuleOptions): void {
  if (typeof rule.freq !== 'number' || rule.freq < 0 || rule.freq > 6) throw new Error('no frequency')
  if (rule.freq === RRule.SECONDLY || rule.freq === RRule.MINUTELY) throw new Error('more often than hourly')
  const inRange = (values: number[], min: number, max: number, allowNegative: boolean) =>
    values.every((v) => Number.isInteger(v) && ((v >= min && v <= max) || (allowNegative && v <= -min && v >= -max)))
  const bymonth = list(rule.bymonth)
  const bymonthday = list(rule.bymonthday)
  if (!inRange(bymonth, 1, 12, false)) throw new Error('BYMONTH out of range')
  if (!inRange(bymonthday, 1, 31, true)) throw new Error('BYMONTHDAY out of range')
  if (!inRange(list(rule.byyearday), 1, 366, true)) throw new Error('BYYEARDAY out of range')
  if (!inRange(list(rule.byweekno), 1, 53, true)) throw new Error('BYWEEKNO out of range')
  if (!inRange(list(rule.bysetpos), 1, 366, true)) throw new Error('BYSETPOS out of range')
  if (!inRange(list(rule.byhour), 0, 23, false)) throw new Error('BYHOUR out of range')
  if (!inRange(list(rule.byminute), 0, 59, false)) throw new Error('BYMINUTE out of range')
  if (!inRange(list(rule.bysecond), 0, 60, false)) throw new Error('BYSECOND out of range')
  if (bymonth.length > 0 && bymonthday.length > 0) {
    // Some chosen day must exist in some chosen month (a 29th of February does: leap years).
    const possible = bymonth.some((m) => bymonthday.some((d) => Math.abs(d) <= DAYS_IN_MONTH[m - 1]))
    if (!possible) throw new Error('no such day in those months')
  }
}

/** How many steps a rule takes between looks at the clock. */
const CLOCK_EVERY_STEPS = 1000

/**
 * Makes the rule throw once it has taken more than MAX_RULE_STEPS steps (it reads `interval` on every step),
 * or when `outOfTime` says so (asked every CLOCK_EVERY_STEPS steps, so one heavy series cannot outlast the budget).
 */
function limitSteps(rule: RRule, outOfTime: () => boolean): void {
  const options = rule.options as { interval: number }
  const interval = options.interval
  let reads = 0
  Object.defineProperty(options, 'interval', {
    configurable: true,
    get() {
      if (++reads > MAX_RULE_STEPS * 2) throw new Error('too many steps')
      if (reads % CLOCK_EVERY_STEPS === 0 && outOfTime()) throw new Error('out of time')
      return interval
    },
  })
}

/**
 * Whether lib/recurrence.ts, which has no limit of its own, can expand a rule from a file for the window [from, to) without
 * running away: a rule without any day is otherwise looked through to the year 9999. The times are wall clocks.
 */
export function canExpandRule(rule: string, start: string, from: string, to: string, outOfTime: () => boolean): boolean {
  try {
    const ff = fastForwardSeries(rule, start, new Date(`${from}Z`))
    const options = RRule.fromString(ff.rule).origOptions
    assertWorkableRule(options)
    const series = new RRule({ ...options, dtstart: new Date(`${ff.start}Z`) }, true)
    limitSteps(series, outOfTime)
    series.between(new Date(`${from}Z`), new Date(`${to}Z`), true, (_d, i) => i < MAX_OCCURRENCES_PER_SERIES)
    return true
  } catch {
    return false
  }
}

const hasBy = (r: RuleOptions) =>
  [r.bymonth, r.bymonthday, r.byyearday, r.byweekno, r.byweekday, r.bysetpos, r.byhour, r.byminute, r.bysecond, r.byeaster, r.bynmonthday, r.bynweekday].some(
    (v) => v !== null && v !== undefined && !(Array.isArray(v) && v.length === 0)
  )

/** Slots of a recurring event whose start falls in (or near) the window. */
function seriesSlots(ev: RawEvent, w: Window, z: Zones, spanMs: number, useRule: boolean, rdates: readonly IcsTime[], outOfTime: () => boolean): Slot[] {
  const zone = z.of(ev.start)
  const isDate = ev.start.kind === 'date'
  const isUtc = ev.start.kind === 'utc'
  const rule = useRule ? ev.rrule : null
  const slots: Slot[] = []
  const rdateSlots = rdates.map((r) => slotOfTime(r, z)).filter((s): s is Slot => s !== null)

  let floatSlots: Date[] = []
  if (rule) {
    try {
      const parts = rule.split(';').filter((p) => p !== '')
      const untilPart = parts.find((p) => /^UNTIL=/i.test(p))
      const body = parts.filter((p) => !/^UNTIL=/i.test(p)).join(';')
      const probe = RRule.parseString(body)
      assertWorkableRule(probe)

      const startWall = `${ev.start.date}T${ev.start.time}`
      const winFrom = z.floatOf(w.start, zone) - spanMs - 2 * DAY_MS
      const winTo = z.floatOf(w.end, zone) + 2 * DAY_MS
      let ff = fastForwardSeries(body, startWall, new Date(winFrom))

      const interval = Math.max(1, probe.interval ?? 1)
      const dt = Date.parse(`${startWall}Z`)
      if (probe.freq === RRule.HOURLY) {
        // Sub-daily: step the start forward by whole days that are also whole periods, so the phase and BY filters hold.
        const periodMs = 3_600_000 * interval
        if (probe.count != null) {
          if ((winFrom - dt) / periodMs > MAX_RULE_STEPS) throw new Error('too many steps')
        } else if (winFrom > dt) {
          const step = (periodMs / gcd(periodMs, DAY_MS)) * DAY_MS
          const k = Math.floor((winFrom - dt) / step) - 1
          if (k > 0) ff = { rule: body, start: new Date(dt + k * step).toISOString().slice(0, 19) }
        }
      } else if (probe.count != null && !hasBy(probe) && (probe.freq === RRule.DAILY || probe.freq === RRule.WEEKLY)) {
        // A plain counted daily or weekly rule: its last date is known, so one that ended before the window is skipped
        // without iterating, and one that is still running starts near the window with the count reduced.
        const periodMs = interval * (probe.freq === RRule.DAILY ? 1 : 7) * DAY_MS
        const lastWall = dt + (probe.count - 1) * periodMs
        if (lastWall + spanMs + 2 * DAY_MS < winFrom) return rdateSlots
        const k = Math.floor((winFrom - dt) / periodMs) - 1
        if (k > 0 && k < probe.count) {
          ff = { rule: RRule.optionsToString({ ...probe, count: probe.count - k }), start: new Date(dt + k * periodMs).toISOString().slice(0, 19) }
        }
      }

      const options = RRule.fromString(ff.rule).origOptions
      // UNTIL is read in the start's own terms.
      if (untilPart) {
        const u = untilPart.slice(6).trim()
        let untilMs = Number.NaN
        if (/^\d{8}$/.test(u)) {
          untilMs = Date.parse(`${u.slice(0, 4)}-${u.slice(4, 6)}-${u.slice(6, 8)}T00:00:00Z`) + (isDate ? 0 : DAY_MS - 1)
        } else {
          const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/i.exec(u)
          if (m) {
            const base = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`)
            untilMs = m[7] && !isUtc ? z.floatOf(base, zone) : base
          }
        }
        if (Number.isFinite(untilMs)) options.until = new Date(untilMs)
      }
      const series = new RRule({ ...options, dtstart: new Date(`${ff.start}Z`) }, true)
      limitSteps(series, outOfTime)
      floatSlots = series.between(new Date(winFrom), new Date(winTo), true, (_d, i) => i < MAX_OCCURRENCES_PER_SERIES)
    } catch {
      // An unreadable, impossible or runaway rule: the event is shown once, at its start.
      const only = slotOfTime(ev.start, z)
      return only ? [only, ...rdateSlots] : rdateSlots
    }
  } else {
    const only = slotOfTime(ev.start, z)
    if (only) slots.push(only)
  }

  for (const d of floatSlots) {
    if (isDate) {
      const date = d.toISOString().slice(0, 10)
      const start = z.instantOfWall(`${date}T00:00:00`, z.allDay)
      if (Number.isFinite(start)) slots.push({ key: `d:${date}`, start, date })
    } else {
      const start = isUtc ? d.getTime() : z.instantOfWall(d.toISOString().slice(0, 19), zone)
      if (Number.isFinite(start)) slots.push({ key: `t:${start}`, start })
    }
  }
  for (const s of rdateSlots) slots.push(s)
  return slots
}

// ---------------------------------------------------------------------------
// Preparing a feed (once per parsed copy) and expanding a window
// ---------------------------------------------------------------------------

/** The wall clock of a time read as UTC, in ms (no time zone involved). NaN when it cannot be read. */
const wallOf = (t: IcsTime): number => Date.parse(`${t.date}T${t.time}Z`)

/** Where an event ends on the wall clock read as UTC: only an approximation of the instant, within MARGIN_MS. */
function wallEnd(ev: RawEvent, start: number): number {
  let end = start
  if (ev.start.kind === 'date') {
    let days = 1
    if (ev.end) days = Math.round((wallOf(ev.end) - start) / DAY_MS)
    else if (ev.durationMs !== null) days = Math.ceil(ev.durationMs / DAY_MS)
    end = start + (days >= 1 ? days : 1) * DAY_MS
  } else if (ev.end) end = wallOf(ev.end)
  else if (ev.durationMs !== null) end = start + ev.durationMs
  return Number.isFinite(end) && end > start ? end : start
}

interface Entry {
  ev: RawEvent
  /** Wall clock (as UTC ms) of the start and of the end. */
  s: number
  e: number
}

interface SeriesEntry extends Entry {
  /** Wall clock of the last date the rule can reach (UNTIL); Infinity when unbounded or unknown. */
  until: number
}

/** A feed ready for windows. Built by prepareFeed; it belongs to the ParsedCalendar it was made from. */
export interface PreparedFeed {
  /** Events that do not recur, by start. */
  singles: Entry[]
  longestSingle: number
  series: SeriesEntry[]
  /** Moved or changed single occurrences of a series (RECURRENCE-ID), by start. */
  overrides: Entry[]
  longestOverride: number
  /** The overrides of each UID, for the dates they take out of the series. */
  overridesByUid: Map<string, RawEvent[]>
}

const prepared = new WeakMap<ParsedCalendar, PreparedFeed>()

function untilWallOf(ev: RawEvent): number {
  const m = ev.rrule ? /(?:^|;)UNTIL=([^;]*)/i.exec(ev.rrule) : null
  if (!m) return Number.POSITIVE_INFINITY
  const u = m[1].trim()
  let ms = Number.NaN
  if (/^\d{8}$/.test(u)) ms = Date.parse(`${u.slice(0, 4)}-${u.slice(4, 6)}-${u.slice(6, 8)}T00:00:00Z`) + (ev.start.kind === 'date' ? 0 : DAY_MS - 1)
  else {
    const t = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/i.exec(u)
    if (t) ms = Date.parse(`${t[1]}-${t[2]}-${t[3]}T${t[4]}:${t[5]}:${t[6]}Z`)
  }
  return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY
}

const byStart = (a: Entry, b: Entry) => a.s - b.s

/** Reads every event once, without converting any time zone. Cached for the lifetime of `feed`. */
export function prepareFeed(feed: ParsedCalendar): PreparedFeed {
  const hit = prepared.get(feed)
  if (hit) return hit
  const out: PreparedFeed = { singles: [], longestSingle: 0, series: [], overrides: [], longestOverride: 0, overridesByUid: new Map() }
  for (const ev of feed.events) {
    if (ev.status === 'CANCELLED') {
      continue
    }
    const s = wallOf(ev.start)
    if (!Number.isFinite(s)) continue
    const entry: Entry = { ev, s, e: wallEnd(ev, s) }
    if (ev.recurrenceId) {
      const mine = out.overridesByUid.get(ev.uid)
      if (mine) mine.push(ev)
      else out.overridesByUid.set(ev.uid, [ev])
      out.overrides.push(entry)
      out.longestOverride = Math.max(out.longestOverride, entry.e - entry.s)
    } else if (ev.rrule !== null || ev.rdates.length > 0) out.series.push({ ...entry, until: untilWallOf(ev) })
    else {
      out.singles.push(entry)
      out.longestSingle = Math.max(out.longestSingle, entry.e - entry.s)
    }
  }
  // A cancelled override still takes its date out of its series.
  for (const ev of feed.events) {
    if (ev.status === 'CANCELLED' && ev.recurrenceId) {
      const mine = out.overridesByUid.get(ev.uid)
      if (mine) mine.push(ev)
      else out.overridesByUid.set(ev.uid, [ev])
    }
  }
  out.singles.sort(byStart)
  out.overrides.sort(byStart)
  prepared.set(feed, out)
  return out
}

/** The entries of `sorted` that may overlap the window, found by binary search on the start; no time zone is used. */
function candidates(sorted: Entry[], longest: number, w: Window): Entry[] {
  const from = w.start - MARGIN_MS - longest
  const to = w.end + MARGIN_MS
  let lo = 0
  let hi = sorted.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (sorted[mid].s < from) lo = mid + 1
    else hi = mid
  }
  const found: Entry[] = []
  for (let i = lo; i < sorted.length && sorted[i].s < to; i++) {
    if (sorted[i].e + MARGIN_MS >= w.start) found.push(sorted[i])
  }
  return found
}

/** Occurrences of the feed that overlap [range.start, range.end), sorted by start. Never throws. */
export function expandFeed(feed: ParsedCalendar, range: { start: Date; end: Date }, opts: ExpandOptions): IcsOccurrence[] {
  return expandFeedWithin(feed, range, opts).occurrences
}

/** Like expandFeed, and says when it stopped because the time budget ran out. */
export function expandFeedWithin(feed: ParsedCalendar, range: { start: Date; end: Date }, opts: ExpandOptions): ExpandResult {
  const out: IcsOccurrence[] = []
  const w: Window = { start: range.start.getTime(), end: range.end.getTime() }
  if (!Number.isFinite(w.start) || !Number.isFinite(w.end) || w.end <= w.start) return { occurrences: out, tooComplex: false }
  const z = new Zones(opts.floatingZone, opts.allDayZone)
  const now = opts.now ?? Date.now
  const budget = opts.budgetMs ?? DEFAULT_BUDGET_MS
  const began = now()
  let tooComplex = false
  const outOfTime = () => {
    if (!tooComplex && now() - began > budget) tooComplex = true
    return tooComplex
  }

  const prep = prepareFeed(feed)

  const push = (ev: RawEvent, slot: Slot, span: ReturnType<typeof spanOf>) => {
    const o = occurrenceOf(ev, slot, span, z)
    if (o && overlaps(o.start.getTime(), o.end.getTime(), w)) out.push(o)
  }
  const pushSingle = (ev: RawEvent) => {
    const slot = slotOfTime(ev.start, z)
    if (slot) push(ev, slot, spanOf(ev, z))
  }

  for (const c of candidates(prep.singles, prep.longestSingle, w)) {
    if (outOfTime()) break
    try {
      pushSingle(c.ev)
    } catch {
      // One bad event never hides the others.
    }
  }

  for (const entry of prep.series) {
    if (tooComplex || outOfTime()) break
    try {
      const { ev, s, e, until } = entry
      const span = e - s
      const startsBeforeEnd = s < w.end + MARGIN_MS
      const ruleAlive = ev.rrule !== null && startsBeforeEnd && until + span + MARGIN_MS > w.start
      const near = (wall: number) => wall < w.end + MARGIN_MS && wall + span + MARGIN_MS > w.start
      // The start is itself an occurrence when only RDATEs repeat the event.
      const startAlive = ev.rrule === null && near(s)
      const rdates = ev.rdates.filter((t) => near(wallOf(t)))
      if (!ruleAlive && !startAlive && rdates.length === 0) continue

      const eventSpan = spanOf(ev, z)
      const spanMs = eventSpan.allDay ? eventSpan.days * DAY_MS : eventSpan.ms
      const excluded = new Set<string>()
      const within = (wall: number) => wall < w.end + MARGIN_MS && wall + MARGIN_MS > w.start - span
      for (const t of ev.exdates) if (within(wallOf(t))) excluded.add(slotKeyOfTime(t, z))
      for (const o of prep.overridesByUid.get(ev.uid) ?? []) if (within(wallOf(o.recurrenceId!))) excluded.add(slotKeyOfTime(o.recurrenceId!, z))
      const seen = new Set<string>()
      for (const slot of seriesSlots(ev, w, z, spanMs, ruleAlive || startAlive, rdates, outOfTime)) {
        if (excluded.has(slot.key) || seen.has(slot.key)) continue
        seen.add(slot.key)
        push(ev, slot, eventSpan)
      }
    } catch {
      // One bad event never hides the others.
    }
  }

  // Overrides stand on their own: shown at their own time, whether or not they have a master here.
  for (const c of candidates(prep.overrides, prep.longestOverride, w)) {
    if (outOfTime()) break
    try {
      pushSingle(c.ev)
    } catch {
      // skip
    }
  }

  out.sort((a, b) => a.start.getTime() - b.start.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return { occurrences: out, tooComplex }
}
