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
  weekdayWithin,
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
/** More events than this is a scan of something that is not a calendar. */
export const MAX_CANDIDATES = 200
/** A title-only block under a date longer than this is a list (a menu, a packing list), not events. */
const MAX_BLOCK_TITLES = 3
const MAX_LINE_LENGTH = 300
/** A date range with times becomes one event a day, up to this many days. */
const MAX_DAILY_EVENTS = 14
/** Longer than this (words left after the date and time are taken out) is a sentence, not an event line. */
const PROSE_WORDS = 7
/** How many lines after an event an address line may still be its place. */
const LOCATION_WINDOW = 4

const RECURRING = new RegExp(
  [
    '\\b(?:every|each|weekly|bi-?weekly|monthly|weekdays|weekends)\\b',
    '\\b(?:mon|tues?|wednes|thurs?|fri|satur|sun)days\\b',
    // "Monday nights", "Sat mornings"
    '\\b(?:mon|tue|tues|wed|wednes|thu|thur|thurs|fri|sat|satur|sun)(?:day)?\\.?\\s+(?:nights|mornings|afternoons|evenings)\\b',
    // "twice a week", "3 times a week", "per week"
    '\\b(?:once|twice|\\d+\\s+times?)\\s+(?:a|per|each)\\s+(?:week|month)\\b',
    '\\bper\\s+(?:week|month)\\b',
  ].join('|'),
  'i'
)
/** Email and print furniture: lines that carry a date or time but never an event, and never set a date header. */
const METADATA = new RegExp(
  [
    '^(?:posted|updated|printed|order(?:ed)?|statement|receipt|invoice|transaction|newsletter|store\\s*#?\\s*\\d)\\b',
    '^(?:revised|as\\s+of|effective|generated|filled|discard\\s+after|autopay|billing\\s+period|delivered|arriving)\\b',
    '^(?:depart|arrive)s?\\s*:',
    '^page\\s+\\d+\\s+of\\s+\\d+',
    '^(?:entry|exit|read)\\s+(?=\\d)',
    '\\blast\\s+updated\\b',
    // A browser's print header: "12/18/26, 10:42 AM  Page title".
    '^\\d{1,2}/\\d{1,2}/\\d{2,4},\\s+\\d{1,2}:\\d{2}\\s*[ap]\\.?m\\b',
    // A mail client's sender line: "Sam Lee <sam@example.com>  Mon, Dec 14 at 8:02 PM".
    '<[^<>\\s]+@[^<>\\s]+>',
  ].join('|'),
  'i'
)
/** "moved from Jan 8 to Jan 9": only the new date is an event. */
const MOVED_FROM = /\b(?:moved|changed|switched|shifted|rescheduled)\s+from\b/i
const EMAIL_HEADER_FIELD = /^(?:from|to|cc|bcc|sent|reply-to)\s*:/i
const EMAIL_DATE = /^date\s*:/i
const EMAIL_WROTE = /^on\s.+\swrote:?$/i
/** A receipt: a total with cents, a cashier, items sold. Nothing on one is an event. */
const RECEIPT = /^[ \t]*(?:sub-?total|total|tax|change(?:[ \t]+due)?|balance(?:[ \t]+due)?|amount(?:[ \t]+due)?)\b[^\n]*\d+\.\d{2}\b|^[ \t]*cashier\b|\b(?:items?[ \t]+sold|tran(?:saction)?[ \t]*#)/im
/** A time zone names the time before it: "6 PM ET", "9 AM Eastern". Abbreviations are upper case, so "PT appointment" and "CT scan" stay events. */
const TIME_ZONE_ABBR = /(?:\d:\d{2}|\d\s*[AaPp]\.?[Mm]\.?)\s*(?:[AaPp]\.?[Mm]\.?\s*)?(?:[ECMP][SD]?T|UTC|GMT)\b/
const TIME_ZONE_NAME = /(?:\d:\d{2}|\d\s*[ap]\.?m\.?)\s*(?:[ap]\.?m\.?\s*)?(?:eastern|pacific|central|mountain)(?:\s+time\b|(?=\s*(?:$|[,;.)])))/i
const timeZoneNamed = (s: string) => TIME_ZONE_ABBR.test(s) || TIME_ZONE_NAME.test(s)
/** The title of a document that carries its own date ("St. Mark's Bulletin - Sunday, December 20"): that date is the issue, not an event. */
const DOCUMENT_TITLE = /\b(?:bulletin|newsletter|minutes|edition)\b/i
/** "Week of Jan 11" heads a week; it is not an event. */
const WEEK_HEADING = /\bweek\s+of\b/i
/** "around 1/4": a date the writer is not sure of. */
const APPROXIMATE_BEFORE_DATE = /\b(?:around|about|approximately|approx\.?|roughly)\s*\(?\s*$/i
/** Several times in a row ("5 & 11 PM", "4, 6 and 11 PM") cannot be told apart from one. */
const LIST_BEFORE_TIME = /\b\d{1,2}(?::\d{2})?\s*(?:,|&|and|or|\/)\s*$/i
/** A short heading line that names a menu. */
const MENU_HEADING = /\bmenu\b/i
/** A line that says a year is not the page's year: a founding date, a revision, a copyright. */
const NOT_A_PAGE_YEAR = /\b(?:founded|established|since|est\.?|copyright|revised|updated|as\s+of|effective|printed|generated|posted|copyright)\b|©/i
/** A heading is short: a long line with a month and year in it is a sentence. */
const MAX_HEADING_WORDS = 8
const PHONE = /\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b|\b\d{3}[-.]\d{4}\b/
/** A title that is a deadline, an expiry, a cancellation or a closing, not something to attend. */
const NOT_ATTENDABLE =
  /\bclosed$|\b(?:due|deadline|expires?|expiry|exp\.?|valid\s+(?:thru|through|until)|last\s+day\s+to|(?:applications?|registration|sign-?ups?)\s+close|cancel(?:l?ed|lation)|postponed|rescheduled)\b|\b(?:office|library|store|building|school\s+office)\s+closed\b|^(?:closed|no\s+(?:practice|game|class(?:es)?|meeting))\b/i
/** A purchase or an order, not an event. */
const TRANSACTION = /\b(?:purchase|visa|mastercard|payment|invoice|receipt|shipped|delivered|refund)\b/i
/** Hedged or past: "last year there was no school", "we hope there is no school". */
const HEDGE = /\b(?:last\s+year|hope|hoping|if|may\s+be|might|could|possibl[ey]|maybe|because|make-?up|decid\w+|will\s+let)\b/i
/** Digits in a title that read like a score, a grade range or a time that could not be read ("7-3", "Tigers 3, Rockets 1", "-5"). */
const UNCLEAR_NUMBERS = /\b\d{1,2}\s*-\s*\d{1,2}\b|\s-\s*\d{1,2}\b|\b[A-Z][a-z]+\s+\d{1,3}\s*[-,]?\s*[A-Z][a-z]+\s+\d{1,3}\b/
/** "ages 6-10", "grades 3-5": a range of numbers that is not a score. */
const AGE_RANGE = /\b(?:ages?|grades?|gr\.?|levels?)\s*\d{1,2}\s*-\s*\d{1,2}\b/gi
const AGE_BEFORE_TIME = /\b(?:ages?|grades?|rooms?|levels?|pages?)[\s,:]*$/i
const DEADLINE_BEFORE_DATE = /\b(?:by|before|until|till|due|due\s+on|deadline|no\s+later\s+than)\s*$/i
const HOURS_LINE = /\bhours\b|\b(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?\s*(?:-|to|through)\s*(?:mon|tue|wed|thu|fri|sat|sun)/i
const NO_SCHOOL = /\b(?:no\s+school|school\s+(?:is\s+)?closed)\b/i

interface Header {
  date: string
  end: string | null
  warnings: string[]
  /** The title that sat on the line before the date, for a time line that has none. */
  headerTitle: string | null
  /** The line that set it. */
  line: number
  /** Set by an event line (a date with its title); a blank line or a title line ends it. A date-only line's header survives one blank line. */
  fromEvent: boolean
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
    .replace(/\b\d+\.\d{2}\b(?!\s*[ap]\.?\s?m\b)/gi, spaces)
}

const candidateKey = (c: ImportCandidate) =>
  [c.title.toLowerCase(), c.date, c.endDate ?? '', c.startTime ?? '', c.endTime ?? ''].join('|')

export function parseEvents(text: string, today: string): ParseResult {
  const candidates: ImportCandidate[] = []
  const skipped: SkippedLine[] = []
  const notes: string[] = []
  try {
    run(text, today, candidates, skipped, notes)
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
  if (unique.length > MAX_CANDIDATES) {
    notes.push(`Only the first ${MAX_CANDIDATES} events are shown. Split the text and import the rest separately.`)
    unique.length = MAX_CANDIDATES
  }
  return { candidates: unique, skipped, notes }
}

function run(text: string, today: string, out: ImportCandidate[], skipped: SkippedLine[], notes: string[]): void {
  const allLines = text.split(/\r?\n/)
  const lines = allLines.slice(0, MAX_LINES)
  if (allLines.length > MAX_LINES) notes.push(`Only the first ${MAX_LINES} lines were read; the rest of the text was left out.`)
  const tooLong = lines.filter((l) => l.length > MAX_LINE_LENGTH).length
  if (tooLong > 0) notes.push(`${tooLong} ${tooLong === 1 ? 'line was' : 'lines were'} over ${MAX_LINE_LENGTH} characters and ${tooLong === 1 ? 'was' : 'were'} not read.`)
  const capped = lines.join('\n')
  if (RECEIPT.test(capped)) {
    skipped.push({ line: lines.find((l) => l.trim() !== '') ?? '', reason: 'this looks like a receipt, not a schedule' })
    return
  }
  const menuDoc = lines.some((l) => {
    const t = normalizeLine(l)
    return MENU_HEADING.test(t) && wordCount(t) <= 6 && !/[.!?]$/.test(t) && !/^(?:subject|re|fwd?)\s*:/i.test(t) && findDates(t).length === 0
  })
  const years: YearContext = { yearHint: null, schoolYear: null, monthHint: null }

  let header: Header | null = null
  /** Title-only lines directly under a header are all-day events. */
  let blockOpen = false
  let pending: { title: string; line: number } | null = null
  let lastEvent = null as ImportCandidate | null
  let sinceEvent = 0
  let lastBlockEvent: { event: ImportCandidate; line: number } | null = null
  let blockEvents: ImportCandidate[] = []
  let subject: string | null = null
  let subjectUsed = false
  let bodyStarted = false
  let inEmailHeader = false
  /** Blank lines directly above the current line. */
  let gap = 0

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
        if (days > MAX_DAILY_EVENTS) {
          skipped.push({ line: source, reason: `a range of more than ${MAX_DAILY_EVENTS} days with a time` })
          return []
        }
        let dayList = Array.from({ length: days }, (_v, i) => addDays(resolved.start, i))
        let warnings = base.warnings
        // A range that starts and ends on weekdays is a school or work week: Saturday and Sunday are left out.
        const dow = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay()
        const isWeekday = (iso: string) => dow(iso) >= 1 && dow(iso) <= 5
        if (isWeekday(resolved.start) && isWeekday(resolved.end) && dayList.some((d) => !isWeekday(d))) {
          dayList = dayList.filter(isWeekday)
          warnings = [...warnings, 'Saturday and Sunday were left out of this range']
        }
        return dayList.map((date) => ({
          ...base, warnings, date, endDate: null, startTime: reading.start, endTime: reading.end, allDay: false,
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
    // A quoted reply ("> I have the dentist Dec 17"): what someone else wrote earlier, not a plan.
    if (/^\s*>/.test(raw)) {
      if (/\d/.test(raw)) skipped.push({ line: normalizeLine(raw), reason: 'quoted from an earlier message' })
      continue
    }
    const line = raw.length > MAX_LINE_LENGTH ? '' : normalizeLine(raw)
    if (line === '') {
      gap++
      // The list under a date ends at once. The header of a date-only line, and a title waiting above it, survive one blank
      // line (OCR puts one between a flyer's lines); two blank lines, or a PDF page break, end them, and so does any blank
      // line after a date that came with its own event.
      blockOpen = false
      blockEvents = []
      lastBlockEvent = null
      if (gap >= 2 || (header && (header.fromEvent || header.line !== i - 1))) header = null
      if (gap >= 2) pending = null
      inEmailHeader = false
      continue
    }
    const gapAbove = gap
    gap = 0
    sinceEvent++
    const adjacentPending = pending && pending.line + 1 + gapAbove === i ? pending.title : null

    // Email headers and labelled lines.
    if (EMAIL_HEADER_FIELD.test(line)) {
      inEmailHeader = true
      continue
    }
    // "Date:" is an email header only inside an email's header block; in "Date: ... / Time: ..." it is the event's date.
    // A "Date:" with a clock time on it is a mail's sent time even when no From: line came first.
    if ((EMAIL_DATE.test(line) && (inEmailHeader || /\d{1,2}:\d{2}|\b\d{1,2}\s*[ap]\.?m\b/i.test(line))) || EMAIL_WROTE.test(line)) continue
    // Posted, updated, printed, order and receipt lines carry a date that is not an event and must not head a block.
    if (METADATA.test(line)) {
      pending = null
      // Listed under "left out" when it carries a date or a time, so the person can see why it was not an event.
      const m = mask(line)
      if (findDates(m).length > 0 || readTimes(m).status !== 'none') skip(line, 'a date or time on a posted, printed, order or footer line, not an event')
      continue
    }
    // A subject line is not an event: a mail's subject and its timestamp say nothing of when something happens.
    const sub = /^subject\s*:\s*(.*)$/i.exec(line)
    if (sub) {
      inEmailHeader = true
      subject = cleanTitle(sub[1].replace(/^(?:re|fwd?)\s*:\s*/i, '')) || null
      continue
    }
    const firstBodyLine = !bodyStarted
    bodyStarted = true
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

    let masked = mask(line)
    // "moved from Jan 8 to Jan 9": only the new date is kept, and the old one is taken out of the line.
    let moved = false
    const mv = MOVED_FROM.exec(masked)
    if (mv) {
      const found = findDates(masked).filter((d) => d.index > mv.index)
      const last = found[found.length - 1]
      if (found.length >= 2) {
        masked = masked.slice(0, mv.index) + ' '.repeat(last.index - mv.index) + masked.slice(last.index)
        moved = true
      } else if (found.length === 1 && found[0].isRange) {
        // "moved from Jan 8 to Jan 9" reads as one range; the new date is the part after "to".
        const part = masked.slice(found[0].index, found[0].index + found[0].length)
        const cut = /\s+(?:to|through|thru)\s+(?=[A-Za-z0-9])/i.exec(part)
        const rest = cut ? part.slice(cut.index + cut[0].length) : ''
        if (/[A-Za-z]|\//.test(rest)) {
          masked = masked.slice(0, mv.index) + ' '.repeat(found[0].index + found[0].length - rest.length - mv.index) + masked.slice(found[0].index + found[0].length - rest.length)
          moved = true
        } else {
          skip(line, 'a moved event with no clear new date')
          continue
        }
      }
    }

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
      const heading = wordCount(masked) <= MAX_HEADING_WORDS && !NOT_A_PAGE_YEAR.test(masked)
      if (!heading) {
        // A year inside a sentence or a footer ("Founded in May 2025", "Revised March 2025") is not the page's year.
      } else if (monthYear && monthIndex(monthYear[1]) !== null) {
        years.yearHint = Number(monthYear[2])
        years.monthHint = monthIndex(monthYear[1])
        years.schoolYear = null
      } else if (/^\s*(20\d{2})\s*$/.test(masked)) {
        years.yearHint = Number(masked.trim())
        years.monthHint = null
      }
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

    if (hasTimeWords && timeZoneNamed(masked)) {
      skip(line, 'the time has a time zone')
      header = null
      blockOpen = false
      continue
    }
    if (dated.length > 0 && PHONE.test(line)) {
      skip(line, 'a phone number is on the line')
      header = null
      blockOpen = false
      continue
    }

    // Dates: a bare weekday counts only with a time and a title (checked below); it never counts beside "hours".
    let dates = dated
    const weekdayOnly = dates.filter((d) => d.weekdayOnly)
    if (weekdayOnly.length > 0 && (dates.length > 1 || !hasTimeWords)) dates = dates.filter((d) => !d.weekdayOnly)
    // A line that is only a weekday ("Tuesday") starts a new day that is not known: the date above no longer holds.
    if (dates.length === 0 && weekdayOnly.length > 0 && !hasTimeWords && wordCount(masked.replace(/[^A-Za-z ]/g, ' ').trim()) === weekdayOnly.length) {
      header = null
      blockOpen = false
      pending = null
      lastBlockEvent = null
      continue
    }

    // Deadlines and RSVPs are not events.
    if (dates.some((d) => DEADLINE_BEFORE_DATE.test(masked.slice(0, d.index))) || (dates.length > 0 && /\brsvp\b/i.test(masked) && !hasTimeWords)) {
      skip(line, 'a deadline, not an event')
      continue
    }
    const gapSpans: TimeSpan[] = []
    if (dates.length > 1) {
      let connected = true
      let either = false
      for (let k = 1; k < dates.length; k++) {
        const from = dates[k - 1].index + dates[k - 1].length
        const gap = masked.slice(from, dates[k].index)
        if (!/^\s*(?:,|and|&|\/|or)?\s*$/i.test(gap)) connected = false
        if (/\bor\b/i.test(gap)) either = true
        gapSpans.push({ index: from, length: dates[k].index - from })
      }
      if (!connected || either) {
        skip(line, either ? 'one of several possible dates' : 'several unrelated dates')
        header = null
        continue
      }
    }

    const resolved: Extract<ResolvedDate, { ok: true }>[] = []
    let failed: string | null = null
    for (const d of dates) {
      // A bare weekday under a dated header is a day of that header's week: the header's days, or the six days after.
      if (d.weekdayOnly && header) {
        const day = weekdayWithin(header.date, header.end, d.weekday!)
        resolved.push({ ok: true, start: day, end: null, warnings: [...header.warnings, 'The day comes from the weekday and the date above it'] })
        continue
      }
      const r = resolveDate(d, today, years)
      if (r.ok) resolved.push(r)
      else failed = r.reason
    }
    if (moved) for (const r of resolved) r.warnings = [...r.warnings, 'This event was moved: check the new date']
    if (failed !== null) {
      skip(line, failed)
      header = null
      blockOpen = false
      pending = null
      continue
    }

    if (WEEK_HEADING.test(masked) || APPROXIMATE_BEFORE_DATE.test(masked.slice(0, dates[0]?.index ?? 0))) {
      skip(line, WEEK_HEADING.test(masked) ? 'a week heading, not an event' : 'an approximate date')
      header = null
      continue
    }
    // Take the dates, then the times, out of the line.
    const dateSpans: TimeSpan[] = [...dates.map((d: DateMatch) => ({ index: d.index, length: d.length })), ...gapSpans]
    const noDates = blankOut(masked, dateSpans)
    const reading = readTimes(noDates)
    const noTimes = blankOut(noDates, reading.status === 'none' ? [] : reading.spans)
    // Something that still looks like a time after the real ones were taken out ("6.30pm", "6:3O PM") is a time we cannot read.
    const leftoverTime = /\d[\d:.]*\s*[ap]\.?\s?m\b|\d[:.]\d|\b[ap]\.\s?m\b|\d:[\dOolI]*[OolI][\dOolI]*\b/i.test(noTimes)

    // ---- A line with no date ----
    if (dates.length === 0) {
      if (reading.status === 'none') {
        if (leftoverTime) {
          skip(line, 'the time could not be read')
          blockOpen = false
          lastBlockEvent = null
          continue
        }
        const title = cleanTitle(noTimes)
        if (title === '') continue
        if (header && blockOpen && titleLike(title) && !streetLike(title)) {
          if (menuDoc) {
            skip(line, 'a menu or list, not an event')
            continue
          }
          if (blockEvents.length >= MAX_BLOCK_TITLES) {
            // Too many title-only lines under one date: a list of items, not events. Take the ones already added back out.
            for (const e of blockEvents) out.splice(out.indexOf(e), 1)
            blockEvents = []
            blockOpen = false
            lastBlockEvent = null
            skip(line, 'a long list under one date, not events')
            continue
          }
          const [c] = make(title, { ok: true, start: header.date, end: header.end, warnings: header.warnings }, reading, null, line)
          out.push(c)
          blockEvents.push(c)
          lastBlockEvent = { event: c, line: i }
          continue
        }
        blockOpen = false
        lastBlockEvent = null
        if (lastEvent && sinceEvent <= LOCATION_WINDOW && !lastEvent.location && addressLike(title)) {
          lastEvent.location = cleanPlace(title)
          continue
        }
        // A title line ends a header that an event line set: what follows is not under that date.
        if (header && header.fromEvent) header = null
        // "Patient: Ava M." is a labelled field, not a title.
        pending = titleLike(title) && !/^[A-Za-z][A-Za-z ]{1,20}:\s/.test(title) ? { title, line: i } : null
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
      blockEvents = []
      if (leftoverTime) {
        skip(line, 'the time could not be read')
        continue
      }
      if (!header) {
        skip(line, 'a time with no date')
        continue
      }
      const split = splitLocation(noTimes)
      if (split.badTime) {
        skip(line, 'the time could not be read')
        continue
      }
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
      // The next title line, or a blank line, ends this date: what follows is not under it.
      ;(header as Header).fromEvent = true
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
    if (split.badTime || leftoverTime) {
      skip(line, 'the time could not be read')
      header = null
      continue
    }
    if (title !== '') {
      const lead = (b.title ? beforeText : afterText).trim()
      const unclear = /^[&,/]?\s*\d{1,2}(?![\w:.%$#])/.test(lead)
        ? 'a number beside the date could not be understood'
        : UNCLEAR_NUMBERS.test(title)
          ? 'numbers that look like a score or a time that could not be read'
          : reading.status === 'ok' && AGE_BEFORE_TIME.test(b.title ? beforeText : afterText)
            ? 'a time that may be an age or grade range'
            : null
      if (unclear) {
        skip(line, unclear)
        header = null
        continue
      }
      if (DOCUMENT_TITLE.test(title)) {
        skip(line, 'the date of the document, not an event')
        header = null
        continue
      }
      if (reading.status === 'ok' && noDates.slice(0, reading.spans[0].index).match(LIST_BEFORE_TIME)) {
        skip(line, 'several times on the line')
        header = null
        continue
      }
      if (UNCLEAR_NUMBERS.test(split.rest.replace(AGE_RANGE, ' ')) && !UNCLEAR_NUMBERS.test(title)) {
        skip(line, 'numbers that look like a score or a time that could not be read')
        header = null
        continue
      }
      if (NOT_ATTENDABLE.test(title) && !NO_SCHOOL.test(title)) {
        skip(line, 'a deadline, a cancellation or a closing, not an event')
        header = null
        continue
      }
      if (TRANSACTION.test(title) || /^(?:order|statement|receipt|invoice)\b/i.test(title)) {
        skip(line, 'a purchase or an order, not an event')
        header = null
        continue
      }
    }
    if (reading.status !== 'none' && reading.status !== 'ok') {
      skip(line, reading.status === 'deadline' ? 'a deadline, not an event' : reading.status === 'ambiguous' ? 'the time could be morning or evening' : 'the time could not be read')
      header = { date: resolved[0].start, end: resolved[0].end, warnings: resolved[0].warnings, headerTitle: null, line: i, fromEvent: false }
      lastEvent = null
      continue
    }

    // A bare weekday never sets a header: it is a day inside the one above, or a guess from today.
    const setHeader = (headerTitle: string | null, fromEvent = false) => {
      if (first.weekdayOnly) return
      header = { date: resolved[0].start, end: resolved[0].end, warnings: resolved[0].warnings, headerTitle, line: i, fromEvent }
    }

    if (title === '') {
      // Only a date (and perhaps a time): a header, or an event whose title is on the line above.
      if (reading.status === 'ok') {
        // The Subject names an event only for a date written for the event. A date with a year and a time right under
        // a Subject is the time the mail was sent, not an event.
        const subjectOk = subject !== null && firstBodyLine && !subjectUsed && first.year === null
        const t = adjacentPending ?? (subjectOk ? subject : null)
        if (!adjacentPending && t) subjectUsed = true
        if (!t || first.weekdayOnly) {
          skip(line, 'a date and time with no title')
          continue
        }
        setHeader(adjacentPending)
        for (const r of resolved) emit(make(t, r, reading, split.location, line))
        continue
      }
      if (resolved.length > 1 || first.weekdayOnly) {
        skip(line, 'a date with no title')
        continue
      }
      setHeader(adjacentPending)
      blockOpen = true
      blockEvents = []
      continue
    }

    if (first.weekdayOnly && reading.status !== 'ok') {
      skip(line, 'a weekday with no date or time')
      continue
    }

    if (reading.status === 'ok') {
      for (const r of resolved) emit(make(title, r, reading, split.location, line))
      if (!prose) setHeader(null, true)
      continue
    }

    // No time.
    if (prose && NO_SCHOOL.test(line)) {
      if (HEDGE.test(line)) {
        skip(line, 'not certain, or about another time')
        continue
      }
      for (const r of resolved) emit(make('No school', r, reading, null, line))
      continue
    }
    // In a menu every dated line is a dish, not an event; an event in a menu has a time.
    if (menuDoc) {
      skip(line, 'a menu or list, not an event')
      continue
    }
    const atStart = beforeText.trim() === ''
    const atEnd = a.title === ''
    if (!prose && (atStart || atEnd) && plausibleTitle(title, 8) && !first.weekdayOnly) {
      for (const r of resolved) emit(make(title, r, reading, split.location, line))
      setHeader(null, true)
      continue
    }
    skip(line, 'a date in a sentence with no time')
  }
}
