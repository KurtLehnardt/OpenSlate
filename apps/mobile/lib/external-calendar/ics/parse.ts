/**
 * Reads an iCal feed (RFC 5545) into events. Only what the calendar needs is
 * read: VEVENTs and the calendar's X-WR-CALNAME. Nothing from the feed is
 * evaluated, and the parser never throws: an event it cannot read is skipped and
 * counted.
 *
 * Times keep the form the feed gave them (UTC, a named zone, floating, or a date
 * for an all-day event); lib/external-calendar/ics/expand.ts turns them into
 * instants for a window.
 */
import { unfoldLines } from './unfold'
import { MAX_TZID_LENGTH, resolveZone } from './zones'

export const MAX_EVENTS = 20_000
export const MAX_TITLE_CHARS = 200
export const MAX_LOCATION_CHARS = 200
export const MAX_NOTES_CHARS = 4000
/** The most RDATE values and the most EXDATE values read per event; the rest are ignored and counted in skippedDates. */
export const MAX_DATES_PER_EVENT = 5000
/** The longest RRULE read; a longer one is treated as unreadable (the event is shown once). */
export const MAX_RRULE_CHARS = 1000

export interface IcsTime {
  kind: 'utc' | 'zoned' | 'floating' | 'date'
  /** YYYY-MM-DD. */
  date: string
  /** HH:MM:SS; 00:00:00 for a date. */
  time: string
  /** The TZID as written (zoned only). */
  tzid?: string
  /** The IANA zone it resolved to, or null when it could not be placed (zoned only). */
  zone?: string | null
}

export interface RawEvent {
  uid: string
  title: string
  notes: string | null
  location: string | null
  /** Upper case: CONFIRMED, TENTATIVE, CANCELLED, or null. */
  status: string | null
  sequence: number
  start: IcsTime
  end: IcsTime | null
  /** From DURATION, in milliseconds, or null. */
  durationMs: number | null
  /** The RRULE value without the property name, or null. */
  rrule: string | null
  rdates: IcsTime[]
  exdates: IcsTime[]
  recurrenceId: IcsTime | null
}

export interface ParsedCalendar {
  /** X-WR-CALNAME, or null. */
  name: string | null
  events: RawEvent[]
  /** Plain sentences about things that may be slightly off. Never holds an address. */
  warnings: string[]
  /** Events that could not be read. */
  skipped: number
  /** RDATE and EXDATE values left out because an event had more than MAX_DATES_PER_EVENT of them. */
  skippedDates: number
  /** VTIMEZONE id to the IANA zone its X-LIC-LOCATION names. */
  zoneHints: Map<string, string>
}

/** True when the text starts like a calendar (after a byte order mark and blank space). */
export function looksLikeCalendar(text: string): boolean {
  return /^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text.slice(0, 2048))
}

interface Prop {
  name: string
  params: Record<string, string>
  value: string
}

/** Splits `NAME;PARAM=v;PARAM="a:b":value` at the first colon outside quotes. */
function parseLine(line: string): Prop | null {
  let inQuote = false
  let colon = -1
  for (let i = 0; i < line.length; i++) {
    const c = line.charCodeAt(i)
    if (c === 34) inQuote = !inQuote
    else if (c === 58 && !inQuote) {
      colon = i
      break
    }
  }
  if (colon <= 0) return null
  const head = line.slice(0, colon)
  const value = line.slice(colon + 1)
  const parts: string[] = []
  let from = 0
  inQuote = false
  for (let i = 0; i < head.length; i++) {
    const c = head.charCodeAt(i)
    if (c === 34) inQuote = !inQuote
    else if (c === 59 && !inQuote) {
      parts.push(head.slice(from, i))
      from = i + 1
    }
  }
  parts.push(head.slice(from))
  const params: Record<string, string> = {}
  for (const p of parts.slice(1)) {
    const eq = p.indexOf('=')
    if (eq <= 0) continue
    params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1, eq + 1 + MAX_PARAM_LENGTH).replace(/^"|"$/g, '')
  }
  return { name: parts[0].trim().toUpperCase(), params, value }
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F]/g

function unescapeText(raw: string): string {
  return raw.replace(/\\([nN,;\\])/g, (_m, c: string) => (c === 'n' || c === 'N' ? '\n' : c)).replace(CONTROL, '')
}

const cut = (s: string, max: number) => (s.length > max ? s.slice(0, max) : s)

/**
 * Text values are cut to a few times their final length before anything else is
 * done to them, so a feed with a megabyte of spaces costs the same as a short one.
 * The margin leaves room for the escapes and the whitespace that are removed after.
 */
const RAW_MARGIN = 4

/** Line breaks (and the space around them) become one space. Linear: no regular expression runs over the text. */
function joinLines(text: string): string {
  if (!text.includes('\n')) return text.trim()
  const pieces: string[] = []
  for (const piece of text.split('\n')) {
    const t = piece.trim()
    if (t !== '') pieces.push(t)
  }
  return pieces.join(' ')
}

function oneLine(raw: string, max: number): string | null {
  const t = cut(joinLines(unescapeText(cut(raw, max * RAW_MARGIN))), max).trim()
  return t === '' ? null : t
}

function multiLine(raw: string, max: number): string | null {
  const t = cut(unescapeText(cut(raw, max * RAW_MARGIN)).trim(), max).trim()
  return t === '' ? null : t
}

const DATE_RE = /^(\d{4})(\d{2})(\d{2})$/
const DATETIME_RE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/i

function validDate(y: number, m: number, d: number): boolean {
  if (y < 1 || m < 1 || m > 12 || d < 1) return false
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate()
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0')

/** The longest parameter value kept (the rest is dropped); a zone name is never this long. */
const MAX_PARAM_LENGTH = 256

/** The zones already resolved in this parse, by the parse's hints map (a new one per parse): each TZID is resolved once. */
const zoneMemo = new WeakMap<ReadonlyMap<string, string>, Map<string, string | null>>()

function zoneOf(tzid: string, hints: ReadonlyMap<string, string>): string | null {
  if (tzid.length > MAX_TZID_LENGTH) return null
  let memo = zoneMemo.get(hints)
  if (!memo) zoneMemo.set(hints, (memo = new Map()))
  if (memo.has(tzid)) return memo.get(tzid) ?? null
  const zone = resolveZone(tzid, hints)
  memo.set(tzid, zone)
  return zone
}

/** One date or date-time value, with the TZID and VALUE parameters of its property. */
function parseTime(value: string, params: Record<string, string>, hints: ReadonlyMap<string, string>, unresolved: Set<string>): IcsTime | null {
  const v = value.trim()
  const isDate = params.VALUE?.toUpperCase() === 'DATE' || DATE_RE.test(v)
  if (isDate) {
    const m = DATE_RE.exec(v.slice(0, 8))
    if (!m || v.length !== 8) return null
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
    if (!validDate(y, mo, d)) return null
    return { kind: 'date', date: `${pad(y, 4)}-${pad(mo)}-${pad(d)}`, time: '00:00:00' }
  }
  const m = DATETIME_RE.exec(v)
  if (!m) return null
  const [y, mo, d, h, mi, s] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])]
  if (!validDate(y, mo, d) || h > 23 || mi > 59 || s > 60) return null
  const date = `${pad(y, 4)}-${pad(mo)}-${pad(d)}`
  const time = `${pad(h)}:${pad(mi)}:${pad(Math.min(s, 59))}`
  if (m[7]) return { kind: 'utc', date, time }
  const tzid = params.TZID
  if (tzid) {
    const zone = zoneOf(tzid, hints)
    if (zone === null) unresolved.add(tzid)
    return { kind: 'zoned', date, time, tzid, zone }
  }
  return { kind: 'floating', date, time }
}

/**
 * Every date in a comma list (EXDATE, RDATE) is added to `out`, which never grows
 * past MAX_DATES_PER_EVENT; the values that do not fit are returned as a count.
 * A PERIOD ("start/end" or "start/duration") counts by its start.
 */
function addTimeList(out: IcsTime[], value: string, params: Record<string, string>, hints: ReadonlyMap<string, string>, unresolved: Set<string>): number {
  const parts = value.split(',')
  const own = { ...params, VALUE: params.VALUE?.toUpperCase() === 'PERIOD' ? 'DATE-TIME' : (params.VALUE ?? '') }
  for (let i = 0; i < parts.length; i++) {
    if (out.length >= MAX_DATES_PER_EVENT) return parts.length - i
    const t = parseTime(parts[i].split('/')[0], own, hints, unresolved)
    if (t) out.push(t)
  }
  return 0
}

const DURATION_RE = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i

function parseDuration(value: string): number | null {
  const m = DURATION_RE.exec(value.trim())
  if (!m || (!m[2] && !m[3] && !m[4] && !m[5] && !m[6])) return null
  const ms = (Number(m[2] ?? 0) * 7 + Number(m[3] ?? 0)) * 86_400_000 + Number(m[4] ?? 0) * 3_600_000 + Number(m[5] ?? 0) * 60_000 + Number(m[6] ?? 0) * 1000
  return m[1] === '-' ? -ms : ms
}

/** Zone ids a VTIMEZONE block names, and the IANA zone its X-LIC-LOCATION gives. */
function collectZoneHints(lines: readonly string[]): Map<string, string> {
  const hints = new Map<string, string>()
  let inZone = false
  let id: string | null = null
  let location: string | null = null
  for (const line of lines) {
    if (line === 'BEGIN:VTIMEZONE') {
      inZone = true
      id = null
      location = null
    } else if (line === 'END:VTIMEZONE') {
      if (inZone && id && location) hints.set(id, location)
      inZone = false
    } else if (inZone) {
      const p = parseLine(line)
      if (!p) continue
      if (p.name === 'TZID' && id === null) id = p.value.trim()
      else if (p.name === 'X-LIC-LOCATION' && location === null) location = p.value.trim()
    }
  }
  return hints
}

const timeKey = (t: IcsTime | null) => (t ? `${t.kind}|${t.date}|${t.time}|${t.tzid ?? ''}` : '')

function buildEvent(props: Prop[], index: number, hints: ReadonlyMap<string, string>, unresolved: Set<string>, onSkippedDates: (n: number) => void): RawEvent | null {
  let uid: string | null = null
  let title: string | null = null
  let notes: string | null = null
  let location: string | null = null
  let status: string | null = null
  let sequence = 0
  let start: IcsTime | null = null
  let end: IcsTime | null = null
  let durationMs: number | null = null
  let rrule: string | null = null
  let recurrenceId: IcsTime | null = null
  const rdates: IcsTime[] = []
  const exdates: IcsTime[] = []
  for (const p of props) {
    switch (p.name) {
      case 'UID':
        if (uid === null) uid = cut(p.value.trim(), 500)
        break
      case 'SUMMARY':
        if (title === null) title = oneLine(p.value, MAX_TITLE_CHARS)
        break
      case 'DESCRIPTION':
        if (notes === null) notes = multiLine(p.value, MAX_NOTES_CHARS)
        break
      case 'LOCATION':
        if (location === null) location = oneLine(p.value, MAX_LOCATION_CHARS)
        break
      case 'STATUS':
        status = p.value.trim().toUpperCase() || null
        break
      case 'SEQUENCE':
        sequence = Number.parseInt(p.value, 10) || 0
        break
      case 'DTSTART':
        if (start === null) start = parseTime(p.value, p.params, hints, unresolved)
        break
      case 'DTEND':
        if (end === null) end = parseTime(p.value, p.params, hints, unresolved)
        break
      case 'DURATION':
        if (durationMs === null) durationMs = parseDuration(p.value)
        break
      case 'RRULE':
        if (rrule === null && p.value.length <= MAX_RRULE_CHARS + 100) {
          const rule = p.value.trim().replace(/^RRULE:/i, '')
          // A rule this long is not a real one: the event is shown once, at its start.
          rrule = rule !== '' && rule.length <= MAX_RRULE_CHARS ? rule : null
        }
        break
      case 'RDATE':
        onSkippedDates(addTimeList(rdates, p.value, p.params, hints, unresolved))
        break
      case 'EXDATE':
        onSkippedDates(addTimeList(exdates, p.value, p.params, hints, unresolved))
        break
      case 'RECURRENCE-ID':
        if (recurrenceId === null) recurrenceId = parseTime(p.value, p.params, hints, unresolved)
        break
    }
  }
  if (start === null) return null
  return {
    uid: uid || `no-uid-${index}`,
    title: title ?? '(No title)',
    notes,
    location,
    status,
    sequence,
    start,
    end,
    durationMs,
    rrule,
    rdates,
    exdates,
    recurrenceId,
  }
}

/** Reads a feed. Never throws. */
export function parseCalendar(text: string): ParsedCalendar {
  const result: ParsedCalendar = { name: null, events: [], warnings: [], skipped: 0, skippedDates: 0, zoneHints: new Map() }
  if (typeof text !== 'string' || !looksLikeCalendar(text)) return result
  try {
    const lines = unfoldLines(text)
    const hints = collectZoneHints(lines)
    result.zoneHints = hints
    const unresolved = new Set<string>()
    const found = new Map<string, RawEvent>()
    let depth = 0 // nesting inside an event (VALARM) or a VTIMEZONE
    let inEvent = false
    let props: Prop[] = []
    let eventIndex = 0
    let capped = false

    const finish = () => {
      if (!inEvent) return
      inEvent = false
      eventIndex++
      const ev = buildEvent(props, eventIndex, hints, unresolved, (n) => {
        result.skippedDates += n
      })
      props = []
      if (!ev) {
        result.skipped++
        return
      }
      const key = `${ev.uid}\u0000${timeKey(ev.recurrenceId)}`
      const previous = found.get(key)
      if (previous) {
        if (ev.sequence >= previous.sequence) found.set(key, ev)
        return
      }
      if (found.size >= MAX_EVENTS) {
        capped = true
        return
      }
      found.set(key, ev)
    }

    for (const line of lines) {
      if (line.length > 12 && line.charCodeAt(0) !== 66 && line.charCodeAt(0) !== 69 && !inEvent && depth === 0) {
        // Outside any event only X-WR-CALNAME is of interest; everything else is skipped quickly.
        if (result.name === null && /^X-WR-CALNAME[;:]/i.test(line)) {
          const p = parseLine(line)
          if (p) result.name = oneLine(p.value, 100)
        }
        continue
      }
      const upper = line.slice(0, 20).toUpperCase()
      if (upper.startsWith('BEGIN:')) {
        const kind = line.slice(6).trim().toUpperCase()
        if (kind === 'VEVENT') {
          if (inEvent) finish() // a missing END:VEVENT
          inEvent = true
          props = []
          depth = 0
        } else if (inEvent || kind === 'VTIMEZONE' || depth > 0) depth++
        continue
      }
      if (upper.startsWith('END:')) {
        const kind = line.slice(4).trim().toUpperCase()
        if (kind === 'VEVENT') {
          finish()
          depth = 0
        } else if (depth > 0) depth--
        continue
      }
      if (inEvent && depth === 0) {
        const p = parseLine(line)
        if (p) props.push(p)
      } else if (!inEvent && depth === 0 && result.name === null && /^X-WR-CALNAME[;:]/i.test(line)) {
        const p = parseLine(line)
        if (p) result.name = oneLine(p.value, 100)
      }
    }
    finish()
    result.events = [...found.values()]
    if (capped) result.warnings.push('This calendar has more than 20,000 events; only the first 20,000 are shown.')
    if (result.skippedDates > 0) result.warnings.push('Some repeating events have more than 5,000 listed dates; the dates after the first 5,000 are ignored.')
    if (unresolved.size > 0) result.warnings.push('Some times use a time zone the app does not know. They are shown in your household time zone, so they may be off by a few hours.')
  } catch {
    result.warnings.push('Part of this calendar could not be read.')
  }
  return result
}
