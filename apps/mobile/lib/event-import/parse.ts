/**
 * Finds events in text: lines from a photo (already in reading order), a PDF
 * or a paste. Pure: no network, no AI, no native code, never throws.
 *
 * It goes line by line and keeps a little state from the lines above (the
 * date a header set, a title waiting for its date). Every rule that skips is
 * deliberate: an event that is not in the text must never appear, and a
 * missed one costs the person only typing it in. See docs/specs/event-import.md.
 */
import {
  addDays,
  daysBetween,
  findDates,
  monthIndex,
  resolveDate,
  type DateMatch,
  type ResolvedDate,
  type YearContext,
} from './dates'
import { readTimes, type TimeReading, type TimeSpan } from './times'
import {
  addressLike,
  cleanPlace,
  cleanTitle,
  cleanTitleDetailed,
  plausibleTitle,
  splitLocation,
  streetLike,
  stripBullets,
  titleLike,
  wordCount,
} from './title'
import type { ImportCandidate, ParseResult, SkippedLine } from './types'

const MAX_LINES = 600
const MAX_LINE_LENGTH = 300
/** A date range with times becomes one event a day, up to this many days. */
const MAX_DAILY_EVENTS = 14
/** Longer than this (words left after the date and time are taken out) is a sentence, not an event line. */
const PROSE_WORDS = 7
/** How many lines after an event an address line may still be its place. */
const LOCATION_WINDOW = 4

const RECURRING = /\b(?:every|each|weekly|bi-?weekly|monthly|weekdays|weekends)\b|\b(?:mon|tues?|wednes|thurs?|fri|satur|sun)days\b/i
const DEADLINE_BEFORE_DATE = /\b(?:by|before|until|till|due|due\s+on|deadline|no\s+later\s+than)\s*$/i
const HOURS_LINE = /\bhours\b|\b(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?\s*(?:-|to|through)\s*(?:mon|tue|wed|thu|fri|sat|sun)/i
const NO_SCHOOL = /\b(?:no\s+school|school\s+(?:is\s+)?closed)\b/i

interface Header {
  date: string
  end: string | null
  warnings: string[]
  /** The title that sat on the line before the date, for a time line that has none. */
  headerTitle: string | null
}

/** Dashes, spaces, quotes and bullets made plain. */
export function normalizeLine(raw: string): string {
  return stripBullets(
    raw
      .replace(/[‐-―−]/g, '-')
      .replace(/[\u00a0\u2007\u202f\t]/g, ' ')
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"')
  )
    .replace(/\s+/g, ' ')
    .trim()
}

const blankOut = (s: string, spans: readonly TimeSpan[]): string => {
  let out = s
  for (const sp of spans) out = out.slice(0, sp.index) + ' '.repeat(sp.length) + out.slice(sp.index + sp.length)
  return out
}

/** Phone numbers, prices, web and email addresses replaced by spaces (same length, so positions hold). */
function mask(line: string): string {
  const spaces = (m: string) => ' '.repeat(m.length)
  return line
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, spaces)
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, spaces)
    .replace(/\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b/g, spaces)
    .replace(/\b\d{3}[-.]\d{4}\b/g, spaces)
    .replace(/\$\s?\d[\d,]*(?:\.\d+)?/g, spaces)
    .replace(/\b\d+\.\d{2}\b/g, spaces)
}

const candidateKey = (c: ImportCandidate) =>
  [c.title.toLowerCase(), c.date, c.endDate ?? '', c.startTime ?? '', c.endTime ?? ''].join('|')

export function parseEvents(text: string, today: string): ParseResult {
  const candidates: ImportCandidate[] = []
  const skipped: SkippedLine[] = []
  try {
    run(text, today, candidates, skipped)
  } catch {
    // A parser bug must never take the screen down; what was found so far is still returned.
  }
  const seen = new Set<string>()
  const unique = candidates.filter((c) => {
    const k = candidateKey(c)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  return { candidates: unique, skipped }
}

function run(text: string, today: string, out: ImportCandidate[], skipped: SkippedLine[]): void {
  const lines = text.split(/\r?\n/).slice(0, MAX_LINES)
  const years: YearContext = { yearHint: null, schoolYear: null }

  let header: Header | null = null
  /** Title-only lines directly under a header are all-day events. */
  let blockOpen = false
  let pending: { title: string; line: number } | null = null
  let subject: string | null = null
  let lastEvent = null as ImportCandidate | null
  let sinceEvent = 0
  let lastBlockEvent: { event: ImportCandidate; line: number } | null = null

  const skip = (line: string, reason: string) => skipped.push({ line, reason })

  const make = (
    title: string,
    resolved: Extract<ResolvedDate, { ok: true }>,
    reading: TimeReading,
    location: string | null,
    source: string
  ): ImportCandidate[] => {
    const base = { title, location, source, warnings: resolved.warnings }
    if (reading.status === 'ok') {
      if (resolved.end) {
        const days = daysBetween(resolved.start, resolved.end) + 1
        if (days > MAX_DAILY_EVENTS) return []
        return Array.from({ length: days }, (_v, i) => ({
          ...base, date: addDays(resolved.start, i), endDate: null,
          startTime: reading.start, endTime: reading.end, allDay: false,
        }))
      }
      return [{ ...base, date: resolved.start, endDate: null, startTime: reading.start, endTime: reading.end, allDay: false }]
    }
    return [{ ...base, date: resolved.start, endDate: resolved.end, startTime: null, endTime: null, allDay: true }]
  }

  const emit = (events: ImportCandidate[]) => {
    if (events.length === 0) return
    out.push(...events)
    lastEvent = events[0]
    sinceEvent = 0
  }

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    const line = raw.length > MAX_LINE_LENGTH ? '' : normalizeLine(raw)
    if (line === '') {
      blockOpen = false
      pending = null
      lastBlockEvent = null
      continue
    }
    sinceEvent++
    const adjacentPending = pending && pending.line === i - 1 ? pending.title : null

    // Email headers and labelled lines.
    if (/^(?:from|to|cc|bcc|sent|reply-to)\s*:/i.test(line)) continue
    const sub = /^subject\s*:\s*(.*)$/i.exec(line)
    if (sub) {
      subject = cleanTitle(sub[1].replace(/^(?:re|fwd?)\s*:\s*/i, '')) || null
      continue
    }
    const what = /^(?:what|event|title)\s*:\s*(.+)$/i.exec(line)
    if (what) {
      const t = cleanTitle(what[1])
      pending = t && plausibleTitle(t) ? { title: t, line: i } : null
      continue
    }
    const where = /^(?:location|where|venue|place)\s*:\s*(.+)$/i.exec(line)
    if (where) {
      const place = cleanPlace(where[1])
      if (place && lastEvent && !lastEvent.location && sinceEvent <= LOCATION_WINDOW + 2) lastEvent.location = place
      continue
    }

    const masked = mask(line)

    // A page's year: "March 2026", "2025-2026", or a year on its own line.
    const dated = findDates(masked)
    if (dated.length === 0) {
      const school = /\b(20\d{2})\s*-\s*(20\d{2}|\d{2})\b/.exec(masked)
      if (school) {
        const first = Number(school[1])
        const second = school[2].length === 2 ? 2000 + Number(school[2]) : Number(school[2])
        if (second === first + 1) years.schoolYear = [first, second]
      }
      const monthYear = new RegExp(`\\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?,?\\s+(20\\d{2})\\b`, 'i').exec(masked)
      if (monthYear && monthIndex(monthYear[1]) !== null) {
        years.yearHint = Number(monthYear[2])
        years.schoolYear = null
      } else if (/^\s*(20\d{2})\s*$/.test(masked)) years.yearHint = Number(masked.trim())
    }

    const hasTimeWords = readTimes(masked).status !== 'none'
    if (RECURRING.test(masked)) {
      if (dated.length > 0 || hasTimeWords) skip(line, 'repeats (recurring events are not imported)')
      header = null
      blockOpen = false
      continue
    }
    if (HOURS_LINE.test(masked) && hasTimeWords) {
      skip(line, 'opening hours')
      continue
    }

    // Dates: a bare weekday counts only with a time and a title (checked below); it never counts beside "hours".
    let dates = dated
    const weekdayOnly = dates.filter((d) => d.weekdayOnly)
    if (weekdayOnly.length > 0 && (dates.length > 1 || !hasTimeWords)) dates = dates.filter((d) => !d.weekdayOnly)

    // Deadlines and RSVPs are not events.
    if (dates.some((d) => DEADLINE_BEFORE_DATE.test(masked.slice(0, d.index))) || (dates.length > 0 && /\brsvp\b/i.test(masked) && !hasTimeWords)) {
      skip(line, 'a deadline, not an event')
      continue
    }
    if (dates.length > 1) {
      let connected = true
      for (let k = 1; k < dates.length; k++) {
        const gap = masked.slice(dates[k - 1].index + dates[k - 1].length, dates[k].index)
        if (!/^\s*(?:,|and|&|\/|or)?\s*$/i.test(gap)) connected = false
      }
      if (!connected) {
        skip(line, 'several unrelated dates')
        header = null
        continue
      }
    }

    const resolved: Extract<ResolvedDate, { ok: true }>[] = []
    let failed: string | null = null
    for (const d of dates) {
      const r = resolveDate(d, today, years)
      if (r.ok) resolved.push(r)
      else failed = r.reason
    }
    if (failed !== null) {
      skip(line, failed)
      header = null
      blockOpen = false
      pending = null
      continue
    }

    // Take the dates, then the times, out of the line.
    const dateSpans: TimeSpan[] = dates.map((d: DateMatch) => ({ index: d.index, length: d.length }))
    const noDates = blankOut(masked, dateSpans)
    const reading = readTimes(noDates)
    const noTimes = blankOut(noDates, reading.status === 'none' ? [] : reading.spans)

    // ---- A line with no date ----
    if (dates.length === 0) {
      if (reading.status === 'none') {
        const title = cleanTitle(noTimes)
        if (title === '') continue
        if (header && blockOpen && titleLike(title) && !streetLike(title)) {
          const [c] = make(title, { ok: true, start: header.date, end: header.end, warnings: header.warnings }, reading, null, line)
          out.push(c)
          lastBlockEvent = { event: c, line: i }
          continue
        }
        blockOpen = false
        lastBlockEvent = null
        if (lastEvent && sinceEvent <= LOCATION_WINDOW && !lastEvent.location && addressLike(title)) {
          lastEvent.location = cleanPlace(title)
          continue
        }
        pending = titleLike(title) ? { title, line: i } : null
        continue
      }
      if (reading.status !== 'ok') {
        skip(line, reading.status === 'deadline' ? 'a deadline, not an event' : reading.status === 'ambiguous' ? 'the time could be morning or evening' : 'the time could not be read')
        blockOpen = false
        lastBlockEvent = null
        lastEvent = null
        continue
      }
      // A time and no date: it belongs to the header above, or it is dropped.
      blockOpen = false
      if (!header) {
        skip(line, 'a time with no date')
        continue
      }
      const split = splitLocation(noTimes)
      let title = cleanTitle(split.rest)
      if (title === '') {
        if (lastBlockEvent && lastBlockEvent.line === i - 1) {
          // "Soccer practice" on one line and "4:30 PM" on the next.
          lastBlockEvent.event.allDay = false
          lastBlockEvent.event.startTime = reading.start
          lastBlockEvent.event.endTime = reading.end
          lastBlockEvent.event.endDate = null
          lastBlockEvent = null
          continue
        }
        title = header.headerTitle ?? ''
      }
      lastBlockEvent = null
      if (!title || !plausibleTitle(title)) {
        skip(line, 'a time with no title')
        continue
      }
      emit(make(title, { ok: true, start: header.date, end: header.end, warnings: header.warnings }, reading, split.location, line))
      continue
    }

    // ---- A line with a date ----
    const first = dates[0]
    const split = splitLocation(noTimes)
    const beforeText = split.rest.slice(0, first.index)
    const afterText = split.rest.slice(first.index)
    const b = cleanTitleDetailed(beforeText)
    const a = cleanTitleDetailed(afterText)
    const title = b.title || a.title
    const stopped = !title && (b.stopped || a.stopped)
    const proseWords = wordCount(split.rest.replace(/\s+/g, ' ').trim())
    const prose = proseWords > PROSE_WORDS
    pending = null
    lastBlockEvent = null
    blockOpen = false

    if (stopped) {
      skip(line, 'not an event')
      header = null
      continue
    }
    if (reading.status !== 'none' && reading.status !== 'ok') {
      skip(line, reading.status === 'deadline' ? 'a deadline, not an event' : reading.status === 'ambiguous' ? 'the time could be morning or evening' : 'the time could not be read')
      header = { date: resolved[0].start, end: resolved[0].end, warnings: resolved[0].warnings, headerTitle: null }
      lastEvent = null
      continue
    }

    const setHeader = (headerTitle: string | null) => {
      header = { date: resolved[0].start, end: resolved[0].end, warnings: resolved[0].warnings, headerTitle }
    }

    if (title === '') {
      // Only a date (and perhaps a time): a header, or an event whose title is on the line above.
      if (reading.status === 'ok') {
        const t = adjacentPending ?? subject
        setHeader(adjacentPending)
        if (!t || first.weekdayOnly) {
          skip(line, 'a date and time with no title')
          continue
        }
        for (const r of resolved) emit(make(t, r, reading, split.location, line))
        continue
      }
      if (resolved.length > 1 || first.weekdayOnly) {
        skip(line, 'a date with no title')
        continue
      }
      setHeader(adjacentPending)
      blockOpen = true
      continue
    }

    if (first.weekdayOnly && reading.status !== 'ok') {
      skip(line, 'a weekday with no date or time')
      continue
    }

    if (reading.status === 'ok') {
      for (const r of resolved) emit(make(title, r, reading, split.location, line))
      if (!prose) setHeader(null)
      continue
    }

    // No time.
    if (prose && NO_SCHOOL.test(line)) {
      for (const r of resolved) emit(make('No school', r, reading, null, line))
      continue
    }
    const atStart = beforeText.trim() === ''
    const atEnd = a.title === ''
    if (!prose && (atStart || atEnd) && plausibleTitle(title, 8) && !first.weekdayOnly) {
      for (const r of resolved) emit(make(title, r, reading, split.location, line))
      setHeader(null)
      continue
    }
    skip(line, 'a date in a sentence with no time')
  }
}
