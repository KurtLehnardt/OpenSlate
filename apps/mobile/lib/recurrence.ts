/**
 * Recurring-event expansion and RRULE editing over wall-clock strings.
 *
 * Event times are stored as wall-clock strings in the household timezone
 * ('YYYY-MM-DDTHH:mm:ss', see lib/wallclock.ts). Recurrence is expanded in
 * "floating UTC": each wall-clock string is read as if it were UTC, the RRULE
 * is expanded on those instants, and every occurrence is formatted back the
 * same way. UTC has no DST, so a 09:00 series stays at 09:00 on both sides of
 * a DST change; the household timezone only matters when a screen turns a
 * wall-clock string into a real instant (parseWallClock(s, tz)).
 *
 * Expansion itself is delegated to `expandRecurringEvents` from
 * @skylite/shared so the web and mobile calendars read RRULEs the same way.
 * Stored rules are a single `RRULE:...` line (readRule accepts nothing else),
 * which every helper here preserves. A rule can come from another device or a
 * backup, so only `ruleDates` of @skylite/shared, which has limits, lets rrule
 * search for dates.
 */
import { RRule } from 'rrule'
import { expandRecurringEvents, gcd, readRule, ruleDates, type Event, type RuleOptions } from '@skylite/shared'
import type { EventRecord } from './db/rows'
import { assertWallClock, isWallClock } from './wallclock'

const DAY_MS = 86_400_000

/** A wall-clock string as a floating-UTC Date. */
export function floating(wallClock: string, field = 'wall-clock time'): Date {
  assertWallClock(wallClock, field)
  return new Date(`${wallClock}Z`)
}

/** A floating-UTC Date back to its wall-clock string. */
export function fromFloating(date: Date): string {
  return date.toISOString().slice(0, 19)
}

/** `wallClock` moved by `ms` milliseconds of wall-clock time (no DST effects). */
export function shiftWallClock(wallClock: string, ms: number): string {
  return ms === 0 ? wallClock : fromFloating(new Date(floating(wallClock).getTime() + ms))
}

/** Wall-clock difference `a - b` in milliseconds. */
export function wallClockDiffMs(a: string, b: string): number {
  return floating(a).getTime() - floating(b).getTime()
}

/**
 * Check a calendar range bound. The calendar screens build bounds from the
 * date fields they display (lib/calendar-layout localDayStart, e.g.
 * '2026-07-01T00:00:00'), the same way the views read stored times; an
 * instant such as Date#toISOString() is rejected rather than reinterpreted.
 */
export function rangeBoundToWallClock(value: string): string {
  if (isWallClock(value)) return value
  throw new Error(
    `Calendar range bound must be a wall-clock string 'YYYY-MM-DDTHH:mm:ss' (lib/calendar-layout localDayStart); got ${JSON.stringify(value)}`
  )
}

// ---------------------------------------------------------------------------
// Occurrence ids
// ---------------------------------------------------------------------------

const OCCURRENCE_SEP = '~'
const STAMP_RE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/

/**
 * Id of one expanded occurrence: `${seriesId}~${yyyymmddThhmmss}`, built from
 * the occurrence's ORIGINAL start (the slot in the series), so React keys
 * stay unique and app/event/[id] can tell which occurrence was opened.
 */
export function occurrenceId(seriesId: string, occurrenceStart: string): string {
  assertWallClock(occurrenceStart, 'occurrenceStart')
  return `${seriesId}${OCCURRENCE_SEP}${occurrenceStart.replace(/[-:]/g, '')}`
}

/** The parts of an occurrence id, or null when `id` is a plain row id. */
export function parseOccurrenceId(id: string): { seriesId: string; occurrenceStart: string } | null {
  const at = id.lastIndexOf(OCCURRENCE_SEP)
  if (at <= 0) return null
  const m = STAMP_RE.exec(id.slice(at + 1))
  if (!m) return null
  const occurrenceStart = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`
  return isWallClock(occurrenceStart) ? { seriesId: id.slice(0, at), occurrenceStart } : null
}

// ---------------------------------------------------------------------------
// Expansion
// ---------------------------------------------------------------------------

/** One calendar entry: a single event, an override row, or an expanded occurrence. */
export type Occurrence<T extends EventRecord> = T & {
  /** The recurring master this entry belongs to, or null for a single event. */
  series_id: string | null
  /** The slot in the series this entry fills (original start), or null for a single event. */
  occurrence_start: string | null
}

/** Overlap with [start, end); a zero-length event counts when start <= its start < end. */
function overlaps(evStart: string, evEnd: string | null, start: string, end: string): boolean {
  if (evStart >= end) return false
  return evStart >= start || (evEnd !== null && evEnd > start)
}

/** How long one occurrence of a series lasts: a year at most, or a wrong end would put every earlier one on every day. */
export const occurrenceMs = (series: Pick<EventRecord, 'start_time' | 'end_time'>): number =>
  series.end_time ? Math.min(366 * DAY_MS, Math.max(0, wallClockDiffMs(series.end_time, series.start_time))) : 0

const asFloatingEvent = (e: EventRecord): Event =>
  ({ ...e, start_time: `${e.start_time}Z`, end_time: e.end_time ? `${e.end_time}Z` : null }) as unknown as Event

/**
 * Expand the rows returned by events.listRange into the entries that overlap
 * [start, end) (wall-clock strings), sorted by start_time then id:
 *   - single events pass through;
 *   - every recurring master is expanded (floating UTC), minus its exdates and
 *     minus the occurrences replaced by an override row (recurrence_parent_id
 *     + original_start); each occurrence gets an occurrenceId() id and the
 *     master's duration;
 *   - override rows appear at their own (possibly moved) time.
 * An override whose master is not among `rows` is shown as a single event.
 */
export function expandEventRows<T extends EventRecord>(rows: readonly T[], start: string, end: string): Occurrence<T>[] {
  assertWallClock(start, 'range start')
  assertWallClock(end, 'range end')
  const out: Occurrence<T>[] = []

  // Slots taken by an override row, per master.
  const replaced = new Set<string>()
  for (const row of rows) {
    if (row.recurrence_parent_id && row.original_start && !row.recurrence_rule) {
      replaced.add(`${row.recurrence_parent_id}|${row.original_start}`)
    }
  }

  for (const row of rows) {
    if (!row.recurrence_rule) {
      if (!overlaps(row.start_time, row.end_time, start, end)) continue
      const isOverride = !!(row.recurrence_parent_id && row.original_start)
      out.push({
        ...row,
        series_id: isOverride ? row.recurrence_parent_id : null,
        occurrence_start: isOverride ? row.original_start : null,
      })
      continue
    }

    const durationMs = occurrenceMs(row)
    // Widen the window back by the duration so occurrences that began before
    // `start` but are still running are found; overlaps() trims the rest.
    const from = new Date(floating(start).getTime() - durationMs)
    const exdates = new Set(row.exdates)
    // Same occurrences, but rrule starts stepping just before the window
    // instead of at a series start that may be years back.
    const ff = fastForwardSeries(row.recurrence_rule, row.start_time, from)
    const seed = { ...row, start_time: ff.start, end_time: null, recurrence_rule: ff.rule }
    for (const inst of expandRecurringEvents([asFloatingEvent(seed)], from, floating(end))) {
      if (!inst.isRecurrenceInstance) {
        // Unusable rule: shared expansion falls back to the single event.
        if (overlaps(row.start_time, row.end_time, start, end)) out.push({ ...row, series_id: null, occurrence_start: null })
        continue
      }
      const occStart = fromFloating(inst.instanceStart)
      const occEnd = row.end_time ? shiftWallClock(occStart, durationMs) : null
      if (!overlaps(occStart, occEnd, start, end)) continue
      if (exdates.has(occStart) || replaced.has(`${row.id}|${occStart}`)) continue
      out.push({
        ...row,
        id: occurrenceId(row.id, occStart),
        start_time: occStart,
        end_time: occEnd,
        series_id: row.id,
        occurrence_start: occStart,
      })
    }
  }

  return out.sort((a, b) => (a.start_time < b.start_time ? -1 : a.start_time > b.start_time ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/**
 * An equivalent series start and rule that begin shortly before `from`, so
 * expanding a window far from the series start does not step through every
 * earlier occurrence (rrule iterates from DTSTART).
 *
 * The start moves by a whole number of INTERVAL periods, at least one full
 * period before `from`, which keeps the period phase (every other week, ...).
 * The defaults rrule derives from DTSTART are written into the rule first
 * (BYMONTHDAY for MONTHLY, BYMONTH + BYMONTHDAY for YEARLY; the time of day
 * and the WEEKLY weekday survive the move unchanged), so every occurrence
 * from the new start on is identical. Occurrences the move drops all lie
 * before the new start, more than a period before `from`.
 *
 * An hourly series moves by whole days that are also whole periods.
 *
 * COUNT rules (the count runs from the real start) and rules with their own
 * DTSTART are returned unchanged, as is any rule that cannot be used.
 */
export function fastForwardSeries(rule: string, start: string, from: Date): { rule: string; start: string } {
  const same = { rule, start }
  const dt = floating(start)
  let opts: RuleOptions
  try {
    opts = readRule(rule, dt)
  } catch {
    return same
  }
  if (opts.count != null || opts.dtstart || opts.tzid) return same
  if (from.getTime() <= dt.getTime()) return same
  const interval = Math.max(1, opts.interval ?? 1)
  const derived = !(opts.byweekno || opts.byyearday || opts.bymonthday || opts.byweekday || opts.byeaster)
  const time = [dt.getUTCHours(), dt.getUTCMinutes(), dt.getUTCSeconds()] as const

  if (opts.freq === RRule.HOURLY || opts.freq === RRule.DAILY || opts.freq === RRule.WEEKLY) {
    const days = opts.freq === RRule.HOURLY ? interval / gcd(interval, 24) : opts.freq === RRule.DAILY ? interval : interval * 7
    const periodMs = days * DAY_MS
    const k = Math.floor((from.getTime() - dt.getTime()) / periodMs) - 1
    return k > 0 ? { rule, start: fromFloating(new Date(dt.getTime() + k * periodMs)) } : same
  }
  if (opts.freq === RRule.MONTHLY) {
    const months = from.getUTCFullYear() * 12 + from.getUTCMonth() - (dt.getUTCFullYear() * 12 + dt.getUTCMonth())
    const k = Math.floor(months / interval) - 1
    if (k <= 0) return same
    const target = dt.getUTCFullYear() * 12 + dt.getUTCMonth() + k * interval
    const next = { ...opts, ...(derived ? { bymonthday: dt.getUTCDate() } : {}) }
    return {
      rule: RRule.optionsToString(next),
      start: fromFloating(new Date(Date.UTC(Math.floor(target / 12), target % 12, 1, ...time))),
    }
  }
  if (opts.freq === RRule.YEARLY) {
    const k = Math.floor((from.getUTCFullYear() - dt.getUTCFullYear()) / interval) - 1
    if (k <= 0) return same
    const next = derived
      ? { ...opts, bymonth: opts.bymonth ?? dt.getUTCMonth() + 1, bymonthday: dt.getUTCDate() }
      : opts
    return {
      rule: RRule.optionsToString(next),
      start: fromFloating(new Date(Date.UTC(dt.getUTCFullYear() + k * interval, 0, 1, ...time))),
    }
  }
  return same
}

/**
 * True when `occurrenceStart` is a slot the series generates (ignoring
 * exdates and overrides). Sync asks it about times as another device sent
 * them: one that names no real day is no slot.
 */
export function isSeriesOccurrence(master: Pick<EventRecord, 'start_time' | 'recurrence_rule'>, occurrenceStart: string): boolean {
  if (!master.recurrence_rule) return false
  try {
    const at = floating(occurrenceStart, 'occurrenceStart')
    const ff = fastForwardSeries(master.recurrence_rule, master.start_time, at)
    return ruleDates(ff.rule, floating(ff.start), at, at, { limit: 1 }).length > 0
  } catch {
    return false
  }
}

/** At most this many occurrences are expanded to find where a COUNT series ends. */
const END_BOUND_LIMIT = 5000
const LAST_DAY = new Date('9999-12-31T23:59:59Z')

/**
 * The latest wall-clock time at which a series that ends (UNTIL or COUNT) can
 * have an occurrence: its last occurrence's start for a COUNT, else its UNTIL.
 * Null when the rule does not end or cannot be read (or a COUNT is too long to
 * expand). A split's old series (splitRule) ends before the cut, and the cut is
 * not after the new series' start (lib/event-series.ts updateFollowing), so the
 * old series' bound is before the new series starts at split time; a later edit
 * of either series can change that, which the sync push allows for (#342).
 */
export function seriesEndBound(rule: string, seriesStart: string): string | null {
  try {
    const opts = readRule(rule)
    const until = opts.until ? fromFloating(opts.until) : null
    if (opts.count === undefined || opts.count === null) return until
    if (opts.count > END_BOUND_LIMIT) return null
    const from = floating(seriesStart)
    const all = ruleDates(opts, from, from, LAST_DAY, { limit: opts.count })
    // Fewer than it counts: UNTIL comes first, or they are too far apart to look for all of them.
    return all.length === opts.count ? fromFloating(all[all.length - 1]) : until
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Rule editing
// ---------------------------------------------------------------------------

function ruleParts(rule: string): { prefix: string; parts: string[] } {
  const prefix = /^RRULE:/i.test(rule) ? 'RRULE:' : ''
  const parts = rule
    .replace(/^RRULE:/i, '')
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean)
  return { prefix, parts }
}

const stamp = (wallClock: string) => `${wallClock.replace(/[-:]/g, '')}Z`

/**
 * Split a series at the occurrence starting `splitAt` (the "this and
 * following" edit and delete). Both halves keep the rule's other parts:
 *   - `before`: ends on the day before `splitAt` (UNTIL=<that day>T235959Z,
 *     floating, or the existing UNTIL when earlier), or with COUNT reduced to
 *     the occurrences before the split; null when nothing comes before it
 *     (`splitAt` at or before the series start).
 *   - `after`: the rule for a new series starting at the split; a COUNT is
 *     reduced by the occurrences already used, and null means nothing
 *     remains (the COUNT is used up).
 */
export function splitRule(rule: string, seriesStart: string, splitAt: string): { before: string | null; after: string | null } {
  assertWallClock(splitAt, 'splitAt')
  const { prefix, parts } = ruleParts(rule)
  const join = (ps: string[]) => `${prefix}${ps.join(';')}`
  if (splitAt <= seriesStart) return { before: null, after: rule }

  const countPart = parts.find((p) => /^COUNT=/i.test(p))
  if (countPart) {
    const count = Number(countPart.split('=')[1])
    let used = 0
    try {
      const from = floating(seriesStart)
      used = ruleDates(rule, from, from, new Date(floating(splitAt).getTime() - 1000), { limit: Infinity }).length
    } catch {
      used = 0
    }
    const others = parts.filter((p) => !/^COUNT=/i.test(p))
    const remaining = count - used
    return {
      before: used > 0 ? join([...others, `COUNT=${used}`]) : null,
      after: remaining > 0 ? join([...others, `COUNT=${remaining}`]) : null,
    }
  }

  const dayBefore = fromFloating(new Date(floating(`${splitAt.slice(0, 10)}T23:59:59`).getTime() - DAY_MS))
  const untilPart = parts.find((p) => /^UNTIL=/i.test(p))
  const existing = untilPart ? untilPart.split('=')[1].toUpperCase() : null
  const others = parts.filter((p) => !/^UNTIL=/i.test(p))
  const newUntil = existing && existing < stamp(dayBefore) ? existing : stamp(dayBefore)
  // Split on the series' first day (sub-daily rules): nothing remains before.
  if (dayBefore < seriesStart) return { before: null, after: rule }
  return { before: join([...others, `UNTIL=${newUntil}`]), after: rule }
}
