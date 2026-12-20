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
 * careless rule cannot hang the app.
 */
import { RRule } from 'rrule'
import { fastForwardSeries } from '../../recurrence'
import { parseWallClock, toWallClock } from '../../wallclock'
import type { IcsTime, ParsedCalendar, RawEvent } from './parse'
import { isKnownZone } from './zones'

export const MAX_OCCURRENCES_PER_SERIES = 2000
/** Past this many steps from the series start to the window, a counted sub-daily series is not expanded. */
const MAX_STEPS_BEFORE_WINDOW = 2_000_000
const DAY_MS = 86_400_000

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

const PERIOD_MS: Partial<Record<number, number>> = { [RRule.HOURLY]: 3_600_000, [RRule.MINUTELY]: 60_000, [RRule.SECONDLY]: 1000 }

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))

/** Slots of a recurring event whose start falls in (or near) the window. */
function seriesSlots(ev: RawEvent, w: Window, z: Zones, spanMs: number): Slot[] {
  const zone = z.of(ev.start)
  const isDate = ev.start.kind === 'date'
  const isUtc = ev.start.kind === 'utc'
  const rule = ev.rrule
  const slots: Slot[] = []
  const rdateSlots = ev.rdates.map((r) => slotOfTime(r, z)).filter((s): s is Slot => s !== null)

  let floatSlots: Date[] = []
  if (rule) {
    try {
      const parts = rule.split(';').filter((p) => p !== '')
      const untilPart = parts.find((p) => /^UNTIL=/i.test(p))
      const body = parts.filter((p) => !/^UNTIL=/i.test(p)).join(';')
      const probe = RRule.parseString(body)
      if (typeof probe.freq !== 'number' || probe.freq < 0 || probe.freq > 6) throw new Error('no frequency')

      const startWall = `${ev.start.date}T${ev.start.time}`
      const winFrom = z.floatOf(w.start, zone) - spanMs - 2 * DAY_MS
      const winTo = z.floatOf(w.end, zone) + 2 * DAY_MS
      let ff = fastForwardSeries(body, startWall, new Date(winFrom))

      const period = PERIOD_MS[probe.freq]
      const interval = Math.max(1, probe.interval ?? 1)
      if (period !== undefined) {
        // Sub-daily: step the start forward by whole days that are also whole periods, so the phase and BY filters hold.
        const periodMs = period * interval
        const dt = Date.parse(`${startWall}Z`)
        if (probe.count != null) {
          if ((winFrom - dt) / periodMs > MAX_STEPS_BEFORE_WINDOW) throw new Error('too many steps')
        } else if (winFrom > dt) {
          const step = (periodMs / gcd(periodMs, DAY_MS)) * DAY_MS
          const k = Math.floor((winFrom - dt) / step) - 1
          if (k > 0) ff = { rule: body, start: new Date(dt + k * step).toISOString().slice(0, 19) }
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
      const series = new RRule({ ...options, dtstart: new Date(`${ff.start}Z`) })
      floatSlots = series.between(new Date(winFrom), new Date(winTo), true, (_d, i) => i < MAX_OCCURRENCES_PER_SERIES)
    } catch {
      // An unreadable or runaway rule: the event is shown once, at its start.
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
  slots.push(...rdateSlots)
  return slots
}

/** Occurrences of the feed that overlap [range.start, range.end), sorted by start. Never throws. */
export function expandFeed(feed: ParsedCalendar, range: { start: Date; end: Date }, opts: ExpandOptions): IcsOccurrence[] {
  const out: IcsOccurrence[] = []
  const w: Window = { start: range.start.getTime(), end: range.end.getTime() }
  if (!Number.isFinite(w.start) || !Number.isFinite(w.end) || w.end <= w.start) return out
  const z = new Zones(opts.floatingZone, opts.allDayZone)

  const overrides = new Map<string, RawEvent[]>()
  const masters: RawEvent[] = []
  for (const ev of feed.events) {
    if (ev.recurrenceId) {
      const list = overrides.get(ev.uid) ?? []
      list.push(ev)
      overrides.set(ev.uid, list)
    } else masters.push(ev)
  }

  const push = (ev: RawEvent, slot: Slot) => {
    const o = occurrenceOf(ev, slot, spanOf(ev, z), z)
    if (o && overlaps(o.start.getTime(), o.end.getTime(), w)) out.push(o)
  }

  for (const ev of masters) {
    try {
      const mine = overrides.get(ev.uid) ?? []
      if (ev.status !== 'CANCELLED') {
        const recurring = ev.rrule !== null || ev.rdates.length > 0
        const span = spanOf(ev, z)
        if (!recurring) {
          const slot = slotOfTime(ev.start, z)
          if (slot) push(ev, slot)
        } else {
          const spanMs = span.allDay ? span.days * DAY_MS : span.ms
          const excluded = new Set(ev.exdates.map((t) => slotKeyOfTime(t, z)))
          for (const o of mine) excluded.add(slotKeyOfTime(o.recurrenceId!, z))
          const seen = new Set<string>()
          for (const slot of seriesSlots(ev, w, z, spanMs)) {
            if (excluded.has(slot.key) || seen.has(slot.key)) continue
            seen.add(slot.key)
            push(ev, slot)
          }
        }
      }
    } catch {
      // One bad event never hides the others.
    }
  }

  // Overrides stand on their own: shown at their own time, whether or not they have a master here.
  for (const list of overrides.values()) {
    for (const ev of list) {
      try {
        if (ev.status === 'CANCELLED') continue
        const slot = slotOfTime(ev.start, z)
        if (slot) push(ev, slot)
      } catch {
        // skip
      }
    }
  }

  return out.sort((a, b) => a.start.getTime() - b.start.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}
