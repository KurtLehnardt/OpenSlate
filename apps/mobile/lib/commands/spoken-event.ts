/**
 * "Dentist tomorrow at three" becomes a title, a day and a time (docs/specs/smart-home.md 5.2). Pure.
 *
 * Reading dates and times in text is lib/event-import, which was made for printed pages. This file brings speech into the
 * form of a page: "half past three" is written as 3:30, "tomorrow" as its date. Then those functions read it. What they
 * leave open, morning or afternoon, is decided here by one rule (`half`), and is always read back before anything is added.
 *
 * NOTHING IS INVENTED. A day without a time is the whole day. A part of the day without a time ("tomorrow evening"), a
 * title without a day, and text with two days or two times lead to a question.
 */
import { addDays, daysBetween, daysInMonth, findDates, isValidYmd, resolveDate, weekdayIndex, weekdayOf, ymd, type DateMatch, type ResolvedDate } from '../event-import/dates'
import { readTimes } from '../event-import/times'
import { cleanTitle, streetLike } from '../event-import/title'
import type { EventDraft } from './types'

/** The clock of the household when it was said. */
export interface SaidWhen {
  /** 'YYYY-MM-DD'. */
  today: string
  /** Minutes since midnight. */
  minute: number
}

/**
 * What a person has to be asked. For `title`, `day` and `time` the answer can be added to the text after a comma. `again`:
 * the text is not clear, and has to be said anew. `repeats`: it is about an event that repeats, which is not added by voice.
 */
export type Unclear = 'title' | 'day' | 'time' | 'again' | 'repeats'
/** `endSaid` is false when no end was said, so that the event has the usual hour. */
export type SpokenResult = { ok: true; event: EventDraft; endSaid: boolean } | { ok: false; what: Unclear; title: string }

export const HOUR_MINUTES = 60
const DAY_MINUTES = 24 * HOUR_MINUTES

/** Stands in the text where a day or a length of time was. It is taken out of what was said first. */
const GAP = '¦'

const HOURS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']
const MINUTES: Record<string, number> = {
  five: 5, ten: 10, fifteen: 15, twenty: 20, 'twenty five': 25, thirty: 30, 'thirty five': 35, forty: 40, 'forty five': 45, fifty: 50, 'fifty five': 55,
  'oh five': 5, ninety: 90,
}
const ORDINALS = [
  'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth',
  'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth', 'twenty first', 'twenty second', 'twenty third', 'twenty fourth', 'twenty fifth',
  'twenty sixth', 'twenty seventh', 'twenty eighth', 'twenty ninth', 'thirtieth', 'thirty first',
]
/** The longest first, so that "twenty first" is not read as "twenty". */
const anyOf = (words: readonly string[]) => [...words].sort((a, b) => b.length - a.length).map((w) => w.replace(' ', '[- ]')).join('|')

const HOUR = `(?:${anyOf(HOURS)}|[01]?\\d|2[0-3])`
const MINUTE_WORD = `(?:${anyOf(Object.keys(MINUTES).filter((w) => w !== 'ninety' && w !== 'five'))})`
const COUNT = `(?:an?|${anyOf(HOURS)}|\\d{1,3})`
const MONTH = '(?:january|february|march|april|may|june|july|august|september|october|november|december)'
const WEEKDAY = '(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)'
const ORDINAL = `(?:${anyOf(ORDINALS)}|\\d{1,2}(?:st|nd|rd|th))`
const MERIDIEM = '[ap]\\.?\\s?m\\b\\.?'
const PART = '(?:morning|afternoon|evening|night)'

const plain = (word: string) => word.toLowerCase().replace(/[-\s]+/g, ' ')
const hourOf = (word: string) => (/^\d/.test(word) ? Number(word) : HOURS.indexOf(plain(word)) + 1)
const countOf = (word: string) => (/^an?$/i.test(word) ? 1 : hourOf(word))
const dayNumber = (word: string) => (/^\d/.test(word) ? parseInt(word, 10) : ORDINALS.indexOf(plain(word)) + 1)
const re = (source: string) => new RegExp(source, 'gi')
const two = (n: number) => String(n).padStart(2, '0')
const clock = (hour: number, minute: number) => `${hour}:${two(minute)}`

/** "At four every Friday". Saying one of them would be wrong, so nothing is added. "Weekly review" is a name. */
const REPEATS = new RegExp(`\\b(?:every|each)\\s+(?:other\\s+|second\\s+|single\\s+|${COUNT}\\s+)?(?:days?|weeks?|months?|years?|weekdays?|weekends?|${PART}|${WEEKDAY})\\b|\\bon\\s+(?:${WEEKDAY}s|weekdays|weekends)\\b`, 'i')

// ---------------------------------------------------------------------------
// The day
// ---------------------------------------------------------------------------

const weekdayAt = (day: string): number => {
  const [y, m, d] = day.split('-').map(Number)
  return weekdayOf(y, m, d)
}
/** This day or the first one after it with that weekday. */
const comingWeekday = (from: string, weekday: number) => addDays(from, (weekday - weekdayAt(from) + 7) % 7)
/** The weekday in the calendar week after this one. Weeks begin on Sunday. */
const nextWeeks = (today: string, weekday: number) => addDays(today, 7 - weekdayAt(today) + weekday)

/** The next month, this one included, that has this day and in which it is not over. */
function comingDayOfMonth(today: string, day: number): string | null {
  let [y, m] = today.split('-').map(Number)
  for (let i = 0; i < 12; i++) {
    if (day >= 1 && day <= daysInMonth(y, m) && ymd(y, m, day) >= today) return ymd(y, m, day)
    if (++m > 12) [y, m] = [y + 1, 1]
  }
  return null
}

/** Months with their day as digits, and every other way to say a day as its date. */
function writeDays(said: string, today: string): string {
  const isDate = (s: string) => findDates(s).some((d) => !d.weekdayOnly)
  let s = said
    .replace(re(`\\b(?:the\\s+)?(${ORDINAL})\\s+of\\s+(${MONTH})\\b`), (_, day: string, month: string) => `${month} ${dayNumber(day)}`)
    .replace(re(`\\b(${MONTH})\\s+(?:the\\s+)?(${ORDINAL})(?!\\w)`), (_, month: string, day: string) => `${month} ${dayNumber(day)}`)
  // With a month and a day, a weekday belongs to them ("Monday, May 3") or to the title ("Taco Tuesday").
  if (isDate(s)) return s

  const from = (word: string) => (/^today$/i.test(word) ? today : /^tomorrow$/i.test(word) ? addDays(today, 1) : comingWeekday(today, weekdayIndex(word)!))
  s = s
    .replace(/\b(?:the\s+)?day\s+after\s+tomorrow\b/gi, addDays(today, 2))
    .replace(re(`\\b(${COUNT})\\s+weeks?\\s+from\\s+(today|tomorrow|${WEEKDAY})\\b`), (_, n: string, word: string) => addDays(from(word), 7 * countOf(n)))
    .replace(re(`\\bin\\s+(${COUNT})\\s+(day|week)s?\\b`), (_, n: string, unit: string) => addDays(today, countOf(n) * (/^w/i.test(unit) ? 7 : 1)))
    .replace(re(`\\bnext\\s+week,?\\s+(?:on\\s+)?(${WEEKDAY})\\b`), (_, day: string) => nextWeeks(today, weekdayIndex(day)!))
    .replace(re(`\\b(${WEEKDAY})(?:\\s+of)?\\s+next\\s+week\\b`), (_, day: string) => nextWeeks(today, weekdayIndex(day)!))
    .replace(re(`\\bnext\\s+(${WEEKDAY})\\b`), (_, day: string) => nextWeeks(today, weekdayIndex(day)!))
    .replace(/\btonight\b/gi, `${today} evening`)
    .replace(re(`\\bthis\\s+(${PART})\\b`), (_, part: string) => `${today} ${part}`)
    .replace(/\btoday\b/gi, today)
    .replace(/\btomorrow\b/gi, addDays(today, 1))
    .replace(/\byesterday\b/gi, addDays(today, -1))
    // "On Friday", "to Sunday", "or Friday": meant as a day whatever else is said.
    .replace(re(`((?:\\b(?:on|this|coming|from|to|through|thru|until|till|or|and)\\s+|^\\s*|,\\s*))(${WEEKDAY})\\b(?!\\s+school\\b)`), (_, before: string, day: string) =>
      `${before}${comingWeekday(today, weekdayIndex(day)!)}`
    )
  if (isDate(s)) return s
  s = s.replace(re(`\\b(${WEEKDAY})\\b(?!\\s+school\\b)`), (day) => comingWeekday(today, weekdayIndex(day)!))
  if (isDate(s)) return s
  return s.replace(re(`\\bon\\s+the\\s+(${ORDINAL})(?=\\s*(?:$|[,.]|(?:at|from|for|in|with|around)\\b))`), (all, day: string) => comingDayOfMonth(today, dayNumber(day)) ?? all)
}

interface Days {
  first: string
  last: string
}

/** The longest event of several days, as for a printed range (lib/event-import/dates.ts). */
const MAX_DAYS = 31

/**
 * A date without a year is the next one. (On a page, one of the last weeks is taken as over.) A weekday that only fits the
 * last one decides for that: "Sunday, December 20".
 */
function comingDate(date: DateMatch, today: string): ResolvedDate {
  const near = resolveDate(date, today, { yearHint: null, schoolYear: null })
  if (!near.ok || date.year !== null || (near.end ?? near.start) >= today) return near
  const next = resolveDate(date, today, { yearHint: Number(near.start.slice(0, 4)) + 1, schoolYear: null })
  return next.ok ? next : near
}

/**
 * The day or days in the text, and the text with a gap for them. `days` is null when there are none, 'unclear' for two.
 * `byWeekday`: they were said as weekdays.
 */
function takeDays(written: string, today: string, byWeekday: boolean): { days: Days | null | 'unclear'; rest: string } {
  const found = findDates(written).filter((d) => !d.weekdayOnly)
  if (found.length === 0) return { days: null, rest: written }
  const end = (d: DateMatch) => d.index + d.length
  const resolved = found.map((d) => comingDate(d, today))
  const spans: { first: string; last: string; from: number; to: number }[] = []
  for (const [i, r] of resolved.entries()) {
    if (!r.ok) return { days: 'unclear', rest: written }
    const [before, d] = [spans[spans.length - 1], found[i]!]
    const between = before ? written.slice(before.to, d.index) : ''
    if (before && before.first === before.last && /^\s*(?:to|through|thru|until|till|-|–)\s*$/i.test(between)) {
      // "From Friday to Monday": the Monday after that Friday, not the one before it.
      const last = r.start < before.first && byWeekday ? addDays(r.start, 7) : r.end ?? r.start
      if (last < before.first || daysBetween(before.first, last) >= MAX_DAYS) return { days: 'unclear', rest: written }
      Object.assign(before, { last, to: end(d) })
    } else spans.push({ first: r.start, last: r.end ?? r.start, from: d.index, to: end(d) })
  }
  const [one, ...others] = spans
  if (others.some((s) => s.first !== one!.first || s.last !== one!.last)) return { days: 'unclear', rest: written }
  let rest = written
  for (const s of spans.reverse()) {
    const before = rest.slice(0, s.from).replace(/(?:^|\s+)(?:on|for|from|this|the|by|coming)\s*$/i, ' ')
    rest = `${before} ${GAP} ${rest.slice(s.to)}`
  }
  return { days: { first: one!.first, last: one!.last }, rest }
}

// ---------------------------------------------------------------------------
// The time
// ---------------------------------------------------------------------------

/** A number after "at" that belongs to something else: "at 12 Oak Street", "from two friends". */
const NOT_A_TIME = /^\s*(?:-|(?:days?|weeks?|months?|years?|people|friends|kids|children|adults|persons?|percent|dollars|tickets?|miles?)\b)/i
const ENDS = new RegExp(`^\\s*(?:$|[${GAP},.!]|(?:to|until|till|-|–)\\s*${HOUR}(?!\\w))`, 'i')
const isStreet = (number: string, after: string) => streetLike(`${number}${after.replace(new RegExp(`\\s*[${GAP},].*$`), '')}`)

/** Every time that was said in words or as a bare hour, in the form 3:30 or 3:30 PM. */
function writeTimes(said: string): string {
  const toHour = (hour: number, minutes: number) => clock(((hour + 10) % 12) + 1, 60 - minutes)
  let s = said
    .replace(re(`\\bhalf\\s+past\\s+(${HOUR})\\b`), (_, h: string) => clock(hourOf(h), 30))
    .replace(re(`\\b(?:a\\s+)?quarter\\s+(past|after|to|of|before|till)\\s+(${HOUR})\\b`), (_, side: string, h: string) =>
      /^(?:past|after)$/i.test(side) ? clock(hourOf(h), 15) : toHour(hourOf(h), 15)
    )
    // Only after "at": "from ten to three" is from ten o'clock.
    .replace(re(`\\b(at\\s+(?:about\\s+|around\\s+)?)(${anyOf(Object.keys(MINUTES))}|[1-5]?\\d)(?:\\s+minutes)?\\s+(past|after|to|before|till)\\s+(${HOUR})(?![\\w:])`), (all, at: string, m: string, side: string, h: string) => {
      const minutes = MINUTES[plain(m)] ?? Number(m)
      const range = /^(?:to|till)$/i.test(side) && /^\d/.test(m)
      return range || !(minutes > 0 && minutes < 60) ? all : `${at}${/^(?:past|after)$/i.test(side) ? clock(hourOf(h), minutes) : toHour(hourOf(h), minutes)}`
    })
    .replace(re(`\\b(${anyOf(HOURS)})[- ](${MINUTE_WORD})\\b(?!\\s+(?:minutes|people|friends|kids))`), (_, h: string, m: string) => clock(hourOf(h), MINUTES[plain(m)]!))
    .replace(re(`\\b(${HOUR})\\s*o'?\\s?clock\\b`), (_, h: string) => clock(hourOf(h), 0))
    .replace(re(`\\b(${HOUR})(:\\d\\d)?\\s*(${MERIDIEM})`), (_, h: string, m: string | undefined, half: string) => `${hourOf(h)}${m ?? ':00'} ${half[0]}m`)
    .replace(re(`\\b(${HOUR})(?=\\s+(?:in\\s+the\\s+(?:morning|afternoon|evening)|at\\s+night)\\b)`), (h) => clock(hourOf(h), 0))
    .replace(re(`((?:\\bat|\\bfrom|\\bbetween|\\baround)\\s+(?:about\\s+|around\\s+)?|[${GAP},]\\s*|^\\s*)(${HOUR})(?![\\w:'/]|\\.\\d|\\s*${MERIDIEM})`), (all, before: string, h: string, at: number, text: string) => {
      const after = text.slice(at + all.length)
      const meant = /[a-z]/i.test(before) ? !NOT_A_TIME.test(after) && !isStreet(h, after) : ENDS.test(after)
      return meant ? `${before}${clock(hourOf(h), 0)}` : all
    })
  // The other end: "4:00 to five".
  s = s.replace(re(`(\\d:\\d\\d(?:\\s*[ap]m)?(?:\\s+(?:in\\s+the\\s+(?:morning|afternoon|evening)|at\\s+night))?\\s*(?:to|until|till|-|–|and)\\s*)(${HOUR})(?![\\w:'/])`), (_, before: string, h: string) => `${before}${clock(hourOf(h), 0)}`)
  s = s.replace(/\bbetween(\s+\d\d?:\d\d(?:\s*[ap]m)?\s+)and\b/gi, 'from$1to')
  // "3:00 in the afternoon", "9:00 at night", "1:00 at night".
  return s.replace(/(\d\d?)(:\d\d)\s+(?:in\s+the\s+(morning|afternoon|evening)|at\s+(night))\b/gi, (all, h: string, m: string, part: string | undefined) => {
    const n = Number(h)
    if (n > 12) return `${h}${m}`
    const early = part ? /^m/i.test(part) : n < 6 || n === 12
    return `${h}${m} ${early ? 'a' : 'p'}m`
  })
}

/** "for two hours", "for an hour and a half": the minutes, and the text with a gap for them. */
function takeLength(s: string): { minutes: number | null; rest: string } {
  let minutes: number | null = null
  const rest = s
    .replace(re(`\\bfor\\s+(?:(half\\s+an)|(${COUNT})(\\s+and\\s+a\\s+half)?)\\s+hours?(\\s+and\\s+a\\s+half)?\\b`), (_, half: string | undefined, n: string | undefined, a: string | undefined, b: string | undefined) => {
      minutes = half ? 30 : countOf(n!) * HOUR_MINUTES + (a || b ? 30 : 0)
      return GAP
    })
    .replace(re(`\\bfor\\s+(${anyOf(Object.keys(MINUTES))}|\\d{1,3})\\s+minutes?\\b`), (_, n: string) => {
      minutes = MINUTES[plain(n)] ?? Number(n)
      return GAP
    })
  return { minutes: minutes !== null && minutes > 0 && minutes <= DAY_MINUTES ? minutes : null, rest }
}

/** Words that tell the half of the day by themselves. */
const LATE = /\b(?:dinner|supper|afternoon|evening|night|bedtime)\b/i
const EARLY = /\b(?:breakfast|brunch|morning)\b/i

/**
 * THE RULE FOR MORNING AND AFTERNOON, for an hour from 1 to 12 that was said without either:
 * 1. A part of the day that was said decides ("tomorrow evening at eight"), else a word of the title ("dinner at seven",
 *    "breakfast at six"; a breakfast is not before four).
 * 2. Else 7 to 11 is in the morning, and 12 and 1 to 6 are noon and the afternoon.
 * 3. Today, when that time is over and the other half of the day is still ahead, it is the other half.
 */
function half(time: number, title: string, part: string | null, now: number | null): number {
  const [early, late] = [time % (12 * HOUR_MINUTES), (time % (12 * HOUR_MINUTES)) + 12 * HOUR_MINUTES]
  const hour = Math.floor(early / HOUR_MINUTES)
  const hint = part ?? title
  if (EARLY.test(hint) && hour >= 4) return early
  if (LATE.test(hint) && !EARLY.test(hint)) return late
  const usual = hour >= 7 ? early : late
  if (now === null || usual > now) return usual
  return usual === early && late > now ? late : usual
}

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * HOUR_MINUTES + Number(hhmm.slice(3))
/** One time alone: its minutes, and whether morning or afternoon is open. */
function oneTime(text: string): { time: number; open: boolean } | null {
  const r = readTimes(text)
  if (r.status === 'ok' && r.end === null) return { time: minutesOf(r.start), open: false }
  const m = r.status === 'ambiguous' ? /^\D*(\d\d?):(\d\d)\D*$/.exec(text) : null
  return m && Number(m[1]) <= 12 ? { time: (Number(m[1]) % 12) * HOUR_MINUTES + Number(m[2]), open: true } : null
}

interface Times {
  start: number
  /** After the start, over midnight if it must be. null when none was said. */
  end: number | null
}

/** The time or the two times in the text, and the text without them. null when there is none, 'unclear' when it is not one. */
function takeTimes(s: string, title: string, part: string | null, now: number | null): { times: Times | null | 'unclear'; rest: string } {
  const found = readTimes(s)
  if (found.status === 'none') return { times: null, rest: s }
  const span = found.spans[0]!
  const said = s.slice(span.index, span.index + span.length)
  const before = s.slice(0, span.index)
  const unclear = { times: 'unclear' as const, rest: s }
  if (found.status !== 'ok' && (found.status !== 'ambiguous' || found.spans.length > 1)) return unclear
  const [a, b] = said.split(/\s*(?:-|–|\bto\b|\buntil\b|\btill\b)\s*/i).map(oneTime)
  if (!a || b === null) return unclear
  const rest = `${before.replace(/(?:^|\s+)(?:at|from|around|about|between|starting|beginning|@)(?:\s+(?:about|around))?\s*$/i, ' ')} ${GAP} ${s.slice(span.index + span.length)}`
  if (!b) return { times: { start: a.open ? half(a.time, title, part, now) : a.time, end: null }, rest }

  const HALF_DAY = 12 * HOUR_MINUTES
  let start = a.time
  // Only the second one says it ("from 11 to 1 PM"): the last such time before it.
  if (a.open && !b.open) start = [a.time + HALF_DAY, a.time].find((t) => t < b.time) ?? a.time + HALF_DAY
  else if (a.open) start = half(a.time, title, part, now)
  // The first such time after the start.
  let end = b.time
  while (end <= start) end += b.open ? HALF_DAY : DAY_MINUTES
  return { times: { start, end }, rest }
}

// ---------------------------------------------------------------------------
// All of it
// ---------------------------------------------------------------------------

const FIRST_WORDS = /^\s*(?:please\s+)?(?:add|schedule)\s+/i
const LAST_WORDS = /\s+(?:to|on|in)\s+(?:my|our|the)\s+calendar\s*$/i

function titleOf(rest: string): string {
  const s = rest.replace(new RegExp(`[\\s,]*${GAP}[\\s,${GAP}]*`, 'g'), ' ').trim()
  // cleanTitle knows words that are no event on a page ("Date", "Reminder"). Somebody who says one means it.
  const bare = s.replace(/^[\s\p{P}]+|[\s,.;:!?-]+$/gu, '')
  return cleanTitle(s) || (/\p{L}{2}/u.test(bare) && !/^(?:at|on|from|to|for|in|the|and|by|an?|until|till)$/i.test(bare) ? bare.charAt(0).toUpperCase() + bare.slice(1) : '')
}

const wall = (day: string, minutes: number): string => {
  const over = Math.floor(minutes / DAY_MINUTES)
  const left = minutes - over * DAY_MINUTES
  return `${addDays(day, over)}T${two(Math.floor(left / HOUR_MINUTES))}:${two(left % HOUR_MINUTES)}:00`
}

export function readSpokenEvent(text: string, { today, minute }: SaidWhen): SpokenResult {
  const said = text.replace(re(GAP), ' ').replace(/[’`´]/g, "'").replace(/\s+/g, ' ').trim().replace(FIRST_WORDS, '').replace(LAST_WORDS, '')
  const unclear = (what: Unclear, rest: string): SpokenResult => ({ ok: false, what, title: titleOf(rest) })
  if (REPEATS.test(said)) return unclear('repeats', said)

  const byWeekday = namesWeekday(said)
  const { days, rest: withoutDays } = takeDays(writeDays(said, today), today, byWeekday)
  if (days === 'unclear') return unclear('again', '')

  // "tomorrow evening": the part of the day goes with the day.
  let part: string | null = null
  const withoutPart = withoutDays.replace(re(`${GAP}\\s+(${PART})\\b`), (_, p: string) => ((part = p), GAP))
  const { minutes: length, rest: withoutLength } = takeLength(withoutPart)
  let clocked = writeTimes(withoutLength)
  // What is left of it had no time in front.
  clocked = clocked.replace(/\b(?:in\s+the\s+(morning|afternoon|evening)|at\s+(night))\b/gi, (_, p?: string, night?: string) => ((part ??= p ?? night ?? null), GAP))

  const ahead = days === null || days.first === today ? minute : null
  const { times, rest } = takeTimes(clocked, titleOf(clocked), part, ahead)
  if (times === 'unclear') return unclear('again', '')
  const title = titleOf(times ? rest : withoutLength === withoutPart ? clocked : withoutPart)

  if (!days && (!times || times.start <= minute)) return unclear('day', rest)
  if (!times && part) return unclear('time', rest)
  if (title === '') return unclear('title', '')
  const day = days ?? { first: today, last: today }

  if (!times) {
    // Without a time, "for three days" is the length.
    const count = re(`\\bfor\\s+(${COUNT})\\s+days\\b`).exec(rest)
    const n = count ? countOf(count[1]!) : 1
    if (!count || n < 2 || n > MAX_DAYS || day.first !== day.last) return { ok: true, event: allDayEvent(title, day.first, day.last), endSaid: true }
    const shorter = titleOf(rest.replace(count[0], GAP))
    return shorter ? { ok: true, event: allDayEvent(shorter, day.first, addDays(day.first, n - 1)), endSaid: true } : unclear('title', '')
  }
  // Whether each day has that time cannot be known.
  if (day.first !== day.last) return unclear('again', '')
  // "On Tuesday at nine", said on a Tuesday at ten.
  const first = day.first === today && times.start <= minute && byWeekday ? addDays(today, 7) : day.first
  const end = times.end ?? times.start + (length ?? HOUR_MINUTES)
  return { ok: true, event: { title, start: wall(first, times.start), end: wall(first, end), allDay: false }, endSaid: times.end !== null || length !== null }
}

/** The day was given as a weekday, and not as a date or as "today". */
const namesWeekday = (said: string): boolean =>
  new RegExp(`\\b${WEEKDAY}\\b`, 'i').test(said) && !/\b(?:today|tonight|this\s+(?:morning|afternoon|evening))\b/i.test(said) && !findDates(said).some((d) => !d.weekdayOnly)

export const allDayEvent = (title: string, first: string, last: string): EventDraft => ({ title, start: `${first}T00:00:00`, end: `${last}T23:59:59`, allDay: true })

/** Whether 'YYYY-MM-DD' is a real day. */
export const isDay = (day: string): boolean => {
  const [y, m, d] = day.split('-').map(Number)
  return /^\d{4}-\d\d-\d\d$/.test(day) && isValidYmd(y!, m!, d!)
}
