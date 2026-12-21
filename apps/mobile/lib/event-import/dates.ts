/**
 * Finding and resolving US English dates in a line of text. Pure.
 *
 * `findDates` returns where dates are in the line, as written. `resolveDate`
 * turns one into real calendar days using the year the page shows, or the
 * next occurrence from today, and checks a written weekday against the
 * calendar.
 */

const MONTH_NAMES = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
]
const WEEKDAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

const MONTH_RE = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?'
const WEEKDAY_RE = 'mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?'
const ORD = '(?:st|nd|rd|th)?'
/** Words after a number that make `1/2` a quantity, not a date. */
const UNIT_AFTER = /^\s*(?:cups?|tsp|tbsp|oz|lbs?|pounds?|gallons?|inch(?:es)?|miles?|hours?|hrs?|of|teaspoons?|tablespoons?|pt|qt|kg|mg|ml|%)\b/i

export interface DateMatch {
  /** Index and length in the line, including a weekday written in front. */
  index: number
  length: number
  /** 0 (Sunday) to 6, when a weekday was written. */
  weekday: number | null
  /** True for a weekday with no month and day. */
  weekdayOnly: boolean
  month: number | null
  day: number | null
  year: number | null
  endMonth: number | null
  endDay: number | null
  endYear: number | null
  isRange: boolean
}

export function monthIndex(name: string): number | null {
  const n = name.toLowerCase().replace(/\./g, '')
  const i = MONTH_NAMES.findIndex((m) => m === n || (n.length >= 3 && m.startsWith(n.slice(0, 3)) && m.startsWith(n)))
  if (i >= 0) return i + 1
  if (n === 'sept') return 9
  return null
}

export function weekdayIndex(name: string): number | null {
  const n = name.toLowerCase().replace(/\./g, '')
  const i = WEEKDAY_NAMES.findIndex((w) => w.startsWith(n.slice(0, 3)))
  return i >= 0 ? i : null
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

export function isValidYmd(year: number, month: number, day: number): boolean {
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)
}

export const pad2 = (n: number) => String(n).padStart(2, '0')
export const ymd = (y: number, m: number, d: number) => `${y}-${pad2(m)}-${pad2(d)}`

export function weekdayOf(year: number, month: number, day: number): number {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay()
}

export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + n))
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())
}

export function daysBetween(a: string, b: string): number {
  const [ya, ma, da] = a.split('-').map(Number)
  const [yb, mb, db] = b.split('-').map(Number)
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86400000)
}

function year4(raw: string | undefined): number | null {
  if (!raw) return null
  const n = Number(raw)
  return raw.length === 2 ? 2000 + n : n
}

function blank(): DateMatch {
  return {
    index: 0, length: 0, weekday: null, weekdayOnly: false, month: null, day: null, year: null,
    endMonth: null, endDay: null, endYear: null, isRange: false,
  }
}

/** All dates in `line`, left to right, none overlapping. */
export function findDates(line: string): DateMatch[] {
  const found: DateMatch[] = []
  const taken = (i: number, len: number) => found.some((f) => i < f.index + f.length && f.index < i + len)
  const wd = `(?:(${WEEKDAY_RE})\\.?,?\\s+)?`

  // 2026-03-03
  for (const m of line.matchAll(/(^|[^\d-])(\d{4})-(\d{2})-(\d{2})(?![\d-])/g)) {
    const i = m.index! + m[1].length
    const d = blank()
    Object.assign(d, { index: i, length: m[0].length - m[1].length, month: Number(m[3]), day: Number(m[4]), year: Number(m[2]) })
    found.push(d)
  }

  // March 3, Mar. 3rd, Tuesday, March 3, March 3-7, March 30 - April 3, March 3, 2026
  const named = new RegExp(
    `${wd}\\b(${MONTH_RE})\\.?\\s+(\\d{1,2})${ORD}(?![\\d:A-Za-z])` +
      `(?:\\s*(?:-|to|through|thru)\\s*(?:(${MONTH_RE})\\.?\\s+)?(\\d{1,2})${ORD}(?![\\d:])(?!\\s*[ap]\\.?m\\b))?` +
      `(?:,?\\s+(20\\d{2})(?![\\d:]))?`,
    'gi'
  )
  for (const m of line.matchAll(named)) {
    if (taken(m.index!, m[0].length)) continue
    const mon = monthIndex(m[2])
    if (mon === null) continue
    const d = blank()
    Object.assign(d, {
      index: m.index!, length: m[0].length, weekday: m[1] ? weekdayIndex(m[1]) : null, month: mon, day: Number(m[3]),
    })
    if (m[5] !== undefined) {
      d.isRange = true
      d.endDay = Number(m[5])
      d.endMonth = m[4] ? monthIndex(m[4]) : mon
    }
    if (m[6]) {
      d.year = Number(m[6])
      if (d.isRange) d.endYear = d.year
    }
    found.push(d)
  }

  // 3/3, 3/3/26, 3/3/2026, 3/9-3/13
  const numeric = new RegExp(
    `(^|[^\\d/.$-])${wd}(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}|\\d{2}))?(?![\\d/A-Za-z])` +
      `(?:\\s*(?:-|to)\\s*(?:(\\d{1,2})/)?(\\d{1,2})(?:/(\\d{4}|\\d{2}))?(?![\\d/:])(?!\\s*[ap]\\.?m\\b))?`,
    'gi'
  )
  for (const m of line.matchAll(numeric)) {
    const index = m.index! + m[1].length
    const length = m[0].length - m[1].length
    if (taken(index, length)) continue
    if (UNIT_AFTER.test(line.slice(index + length))) continue
    const mon = Number(m[3])
    const day = Number(m[4])
    if (mon < 1 || mon > 12 || day < 1 || day > 31) continue
    const d = blank()
    Object.assign(d, { index, length, weekday: m[2] ? weekdayIndex(m[2]) : null, month: mon, day, year: year4(m[5]) })
    if (m[7] !== undefined) {
      d.isRange = true
      d.endMonth = m[6] !== undefined ? Number(m[6]) : mon
      d.endDay = Number(m[7])
      d.endYear = year4(m[8]) ?? d.year
    }
    found.push(d)
  }

  // A weekday on its own: "Tuesday", "Tue". Not part of "Mon-Fri", not a plural, not already inside a date.
  for (const m of line.matchAll(new RegExp(`\\b(${WEEKDAY_RE})\\b\\.?`, 'gi'))) {
    const i = m.index!
    if (taken(i, m[0].length)) continue
    const before = line.slice(0, i)
    const after = line.slice(i + m[0].length)
    // "Sunday School" names a thing; it is not a day.
    if (/^\s+school\b/i.test(after)) continue
    if (new RegExp(`(?:${WEEKDAY_RE})\\.?\\s*[-/&]\\s*$`, 'i').test(before)) continue
    if (new RegExp(`^\\s*[-/&]\\s*(?:${WEEKDAY_RE})\\b`, 'i').test(after)) continue
    const d = blank()
    Object.assign(d, { index: i, length: m[0].length, weekday: weekdayIndex(m[1]), weekdayOnly: true })
    found.push(d)
  }

  return found.sort((a, b) => a.index - b.index)
}

export interface YearContext {
  /** An explicit year the page shows ("March 2026"), or null. */
  yearHint: number | null
  /** A school year "2025-2026" as [first, second], or null. */
  schoolYear: [number, number] | null
  /** The month a heading such as "December 2026" named, so a date in a nearby month can fall in the next or the last year. */
  monthHint?: number | null
}

export type ResolvedDate =
  | { ok: true; start: string; end: string | null; warnings: string[] }
  | { ok: false; reason: string }

/** The next date on or after `today` that falls on `weekday`. */
export function nextWeekday(today: string, weekday: number): string {
  const [y, m, d] = today.split('-').map(Number)
  const delta = (weekday - weekdayOf(y, m, d) + 7) % 7
  return addDays(today, delta)
}

/**
 * The day a bare weekday names under a dated header: the first day from the header's first day to six days after its
 * last day that falls on `weekday`. A week of days always holds every weekday, so this always finds one.
 */
export function weekdayWithin(start: string, end: string | null, weekday: number): string {
  const last = addDays(end ?? start, 6)
  for (let d = start; d <= last; d = addDays(d, 1)) {
    const [y, m, dd] = d.split('-').map(Number)
    if (weekdayOf(y, m, dd) === weekday) return d
  }
  return nextWeekday(start, weekday)
}

const MAX_RANGE_DAYS = 31
/** A date this recent with no year is kept as past, not moved to next year. */
const RECENT_PAST_DAYS = 60

export function resolveDate(m: DateMatch, today: string, ctx: YearContext): ResolvedDate {
  const [ty] = today.split('-').map(Number)
  if (m.weekdayOnly) {
    const start = nextWeekday(today, m.weekday!)
    return { ok: true, start, end: null, warnings: [`Only a weekday was written: used the first ${WEEKDAY_NAMES[m.weekday!]} on or after today`] }
  }
  const month = m.month!
  const day = m.day!
  const warnings: string[] = []
  let year: number
  let hinted = false
  if (m.year !== null) year = m.year
  else if (ctx.schoolYear) {
    year = month >= 7 ? ctx.schoolYear[0] : ctx.schoolYear[1]
    warnings.push(`Year assumed: ${year}`)
  } else {
    const endOf = (y: number): string | null => {
      if (!isValidYmd(y, month, day)) return null
      if (!m.isRange) return ymd(y, month, day)
      const em = m.endMonth!
      const ed = m.endDay!
      const ey = em < month || (em === month && ed < day) ? y + 1 : y
      return isValidYmd(ey, em, ed) ? ymd(ey, em, ed) : null
    }
    const startOf = (y: number) => (isValidYmd(y, month, day) ? ymd(y, month, day) : null)
    // No year on the page: the next time this date comes round, or the one that just ended or is running now.
    const fromToday = (): number => {
      const lastEnd = endOf(ty - 1)
      const lastStart = startOf(ty - 1)
      // Over New Year: last year's date still running today, or over less than 60 days ago, is the one meant.
      if (lastEnd !== null && lastStart !== null && lastEnd >= addDays(today, -RECENT_PAST_DAYS)) {
        if (lastEnd < today) warnings.push('This date has already passed')
        return ty - 1
      }
      const end = endOf(ty)
      if (end !== null && end < today) {
        if (daysBetween(end, today) <= RECENT_PAST_DAYS) {
          warnings.push('This date has already passed')
          return ty
        }
        warnings.push(`Year assumed: ${ty + 1}`)
        return ty + 1
      }
      return ty
    }
    if (ctx.yearHint !== null) {
      year = ctx.yearHint
      if (ctx.monthHint) {
        // The year that puts the date nearest the heading's month: "December 2026" then "Jan 5" is January 2027.
        const at = (y: number) => Math.abs((y * 12 + month) - (ctx.yearHint! * 12 + ctx.monthHint!))
        for (const y of [ctx.yearHint - 1, ctx.yearHint + 1]) if (at(y) < at(year)) year = y
      }
      const end = endOf(year)
      // A heading's year that puts the date more than 60 days back is not trusted: the date is read as if there were no heading.
      if (end !== null && daysBetween(end, today) > RECENT_PAST_DAYS) year = fromToday()
      else {
        warnings.push(`Year assumed: ${year}`)
        hinted = true
      }
    } else year = fromToday()
  }
  if (Math.abs(year - ty) > 2) return { ok: false, reason: 'the year looks wrong' }
  if (!isValidYmd(year, month, day)) return { ok: false, reason: 'not a real date' }
  if (m.weekday !== null && weekdayOf(year, month, day) !== m.weekday) {
    return { ok: false, reason: 'the weekday does not match the date' }
  }
  const start = ymd(year, month, day)
  const passed = (last: string) => {
    if (hinted && last < today && !warnings.includes('This date has already passed')) warnings.push('This date has already passed')
  }
  if (!m.isRange) {
    passed(start)
    return { ok: true, start, end: null, warnings }
  }

  const endMonth = m.endMonth!
  const endDay = m.endDay!
  let endYear = m.endYear ?? year
  if (isValidYmd(endYear, endMonth, endDay) && ymd(endYear, endMonth, endDay) < start && m.endYear === null) endYear += 1
  if (!isValidYmd(endYear, endMonth, endDay)) return { ok: false, reason: 'not a real date range' }
  const end = ymd(endYear, endMonth, endDay)
  if (end < start) return { ok: false, reason: 'the range ends before it starts' }
  if (daysBetween(start, end) + 1 > MAX_RANGE_DAYS) return { ok: false, reason: 'the range is too long' }
  passed(end)
  if (end === start) return { ok: true, start, end: null, warnings }
  return { ok: true, start, end, warnings }
}
