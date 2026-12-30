/**
 * "Dentist tomorrow at three" becomes a title, a day and a time (docs/specs/smart-home.md 5.3). Pure.
 *
 * IT IS CLOSED. Every word about time is taken out of the text as a mark of its kind: a day, a time, a part of the day, a
 * length. What is left is the title. Before anything is answered, `leftOver` looks through it: a repetition, a length, the
 * end of a range, a phrase about a day, or a number beside a word such as "at" or "until" that nobody took leads to a
 * question. So a word about time never stays in the title in silence and never disappears, also one that is not known
 * here. The everyday phrases are understood. For the others it is better to ask once too often.
 *
 * NOTHING IS INVENTED. A day without a time is the whole day. A part of the day without a time ("tomorrow evening"), a
 * title without a day, and text with two days or two times lead to a question.
 *
 * Dates with a month are read by lib/event-import/dates.ts. The cleaner for titles of printed pages is not used: it drops
 * words such as "my" and "daily", and somebody who says them means them.
 */
import { addDays, daysBetween, daysInMonth, findDates, isValidYmd, resolveDate, weekdayIndex, weekdayOf, ymd, type DateMatch } from '../event-import/dates'
import { streetLike } from '../event-import/title'
import {
  CLOCK, COUNT, DAY_MINUTES, HALF_DAY, HOUR_MINUTES, isTimeAlone, NUMBER, numberOf, ORDINAL, ordinalOf, PART, partOf, re, readClock, timeInPart, type Clock, type PartName,
} from './spoken-words'
import type { EventDraft } from './types'

export { HOUR_MINUTES }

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

/** The longest event of several days, as for a printed range (lib/event-import/dates.ts). */
const MAX_DAYS = 31
/** Longer than this from one said time to another is a misunderstanding: "from 5 PM to 3 PM". */
const MAX_SPAN = 16 * HOUR_MINUTES

// ---------------------------------------------------------------------------
// The marks
// ---------------------------------------------------------------------------

/**
 * `weekday`: by its name, so the next one. `number`: by its number in the month. `date`: with its month, or "next Friday".
 * `near`: "today", "in two days".
 */
interface Day {
  kind: 'day'
  first: string
  last: string
  by: 'weekday' | 'number' | 'date' | 'near'
  /** Only the end of a range needs these: the first such day after its start. */
  weekday?: number
  number?: number
}
/** `end` is null when none was said. `exact`: counted from now ("in two hours"), so it brings its day with it. */
interface Time extends Clock {
  kind: 'time'
  end: Clock | null
  exact?: true
}
type Mark =
  | Day
  | Time
  | { kind: 'part'; part: PartName }
  | { kind: 'length'; minutes: number; days: number }
  | { kind: 'wholeDay' }
  /** "Next week": the day is still open, and "Friday" beside it is a Friday in it. */
  | { kind: 'window'; first: string; last: string }
  /** Words of the title that look like a day or a number: "Christmas", "1 on 1". */
  | { kind: 'name'; day?: true }
type Kind = Mark['kind']

/** Each mark is one character that no text has. Its block tells the kind, so that a pattern can name it. */
const KINDS: readonly Kind[] = ['day', 'time', 'part', 'length', 'wholeDay', 'window', 'name']
const BLOCK = 0x200
const codeOf = (kind: Kind) => 0xe000 + KINDS.indexOf(kind) * BLOCK
const hex = (n: number) => `\\u${n.toString(16)}`
const blockOf = (...kinds: Kind[]) => kinds.map((k) => `${hex(codeOf(k))}-${hex(codeOf(k) + BLOCK - 1)}`).join('')
const [D, T] = (['day', 'time'] as const).map((k) => `[${blockOf(k)}]`)
/** Everything that was understood as a time. A name is not. */
const WHEN = blockOf('day', 'time', 'part', 'length', 'wholeDay', 'window')
const M = `[${WHEN}]`
const ANY_MARK = /[\ue000-\uefff]/g

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

const WEEKDAY = '(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)'
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const MONTH = `(?:${MONTHS.join('|')})`
/** Without the ones that are also names or words. */
const ONLY_MONTH = '(?:january|february|july|september|october|november|december)'
const LONG = '(?:day|night|week|fortnight|weekend|month|year)'
const UNIT = `(?:(?:second|minute|hour|${LONG})s?|mins?|hrs?)`
const TO = '(?:to|until|till|through|thru|-|–)'
const RELATED = '(?:to|until|till|through|thru|by|before|after|since|or|and|not|no|than|except|within|past|last|following|end\\s+of)'

/** After a time these begin the next part of the sentence: "at three with Sam". Any other word can belong to a name. */
const GOES_ON = `(?:with|from|to|until|till|through|for|in|on|at|and|or|by|the|my|our|his|her|their|your|not|no|but|before|after|then|because|if|when|per|of|a|an|is|are)`
const nextIs = (words: string) => new RegExp(`^\\s*${words}\\b`, 'i')
const ENDS = new RegExp(`^\\s*(?:$|[,.;!?)–-]|[\\ue000-\\uefff])`)
/** What may follow "the 15th" when it is a day: the end of the phrase, or a clear time. "The 5th grade" is none. */
const DAY_ENDS = `(?=\\s*(?:$|[,.;!?\\ue000-\\uefff-]|${GOES_ON}\\b|\\d{1,2}(?::\\d\\d)?\\s?[ap]\\.?m\\b))`
const isEnd = (after: string) => ENDS.test(after)
const isWord = (after: string) => !isEnd(after) && ![GOES_ON, UNIT, NUMBER].some((words) => nextIs(words).test(after))

const REPEATS = new RegExp(
  [
    `\\b(?:every|each)\\s+(?:other\\s+|second\\s+|single\\s+|${COUNT}\\s+|${ORDINAL}\\s+)?(?:${UNIT}|weekdays?|${PART}s?|${WEEKDAY}s?)\\b`,
    `\\b${WEEKDAY}s\\b|\\b(?:weekdays|weeknights|weekends|mornings|evenings|nights)\\b`,
    `\\b(?:once|twice|${COUNT}\\s+times)\\s+(?:an?|per|every|each)\\s+${UNIT}\\b`,
    `\\b(?:annually|recurring|repeating|repeatedly|regularly)\\b`,
  ].join('|'),
  'i'
)
const REPEATED = '(?:daily|nightly|hourly|weekly|biweekly|bi-weekly|fortnightly|monthly|quarterly|yearly)'

const date = (month: number, day: number) => () => [month, day] as const
const nthWeekday = (year: number, month: number, weekday: number, n: number): string => {
  const first = 1 + ((weekday - weekdayOf(year, month, 1) + 7) % 7)
  const day = n > 0 ? first + (n - 1) * 7 : first + 28 <= daysInMonth(year, month) ? first + 28 : first + 21
  return day <= daysInMonth(year, month) ? ymd(year, month, day) : ''
}
/**
 * Days with a name. `own`: the words mean that day and nothing else ("Christmas Eve"). The others are often only part of a
 * title: a Christmas party is not on Christmas. null: its date is not known here, so it is asked for.
 */
const HOLIDAYS: readonly { words: string; own?: boolean; day: ((year: number) => readonly [number, number]) | null }[] = [
  { words: "christmas\\s+eve", own: true, day: date(12, 24) },
  { words: "christmas\\s+day", own: true, day: date(12, 25) },
  { words: 'christmas', day: date(12, 25) },
  { words: "new\\s+year'?s?'?\\s+eve", own: true, day: date(12, 31) },
  { words: "new\\s+year'?s?'?\\s+day", own: true, day: date(1, 1) },
  { words: "new\\s+year'?s?'?", day: null },
  { words: "(?:the\\s+)?(?:fourth|4th)\\s+of\\s+july|independence\\s+day", own: true, day: date(7, 4) },
  { words: 'halloween', day: date(10, 31) },
  { words: "valentine'?s?'?(?:\\s+day)?", day: date(2, 14) },
  { words: 'thanksgiving(?:\\s+day)?', day: (y) => [11, Number(nthWeekday(y, 11, 4, 4).slice(8))] },
  { words: "(?:easter|palm|super\\s+bowl)\\s+sunday|easter\\s+monday|cyber\\s+monday|(?:fat|shrove|giving)\\s+tuesday|ash\\s+wednesday|maundy\\s+thursday|(?:good|black)\\s+friday", day: null },
  { words: "easter|hanukkah|kwanzaa|passover|ramadan|diwali|(?:mother|father|veteran|president|patrick|martin\\s+luther\\s+king)'?s?'?\\s+day|(?:memorial|labor|columbus|mlk|boxing|earth|groundhog)\\s+day", day: null },
]

/** Day names of the title that are also the day, when no other is said. */
const NAMED_DAYS = `(?:sunday\\s+school|taco\\s+tuesday)`
/** "9 to 5" is not in here: as a title it is rare, and as a time it is common. */
const NOT_NUMBERS = '(?:1\\s+on\\s+1|one\\s+on\\s+one|7-?eleven|24\\s*/\\s*7)'

/** "Half day Friday", "last day of school June 11". Not "for a half day", and not the last day of a month. */
const SCHOOL_DAYS = `(?:(?<!\\b(?:for|in|an?|and|of)\\s)(?:half|½)[- ]day\\b|\\blast\\s+day(?=\\s+(?:(?:to|for|at)\\s+[a-z]|of\\s+(?!(?:(?:the|this|next|each|every)\\s+)?(?:${LONG}|${MONTH})\\b)\\w)))`
/** "Two week follow up" is how old something is, and "two week summer camp" how long it lasts. Of other weeks nobody knows. */
const CHECKS = '(?:follow|check|recheck|re-check|well|visit(?!\\s+(?:to|with|from)\\b)|scan|ultrasound|shots?|vaccin|appointment|weigh)'
const TRIPS = "(?:[\\w']+\\s+)?(?:vacation|holiday|trip|cruise|tour|camp|break|stay|visit|retreat|course|class|program|workshop|conference|festival)"

const FIRST_WORDS = /^\s*(?:(?:please|can\s+you|could\s+you)\s+)*(?:(?:add|schedule)\s+(?:(?:an?\s+|the\s+)?(?:new\s+)?event\s+(?:called\s+|named\s+|for\s+)?)?|(?:create|make)\s+(?:an?\s+|the\s+)?(?:new\s+)?event\s+(?:called\s+|named\s+|for\s+)?|put\s+(?=.*\bon\s+(?:my|our|the)\s+calendar\b))/i
const CALENDAR = /\s+(?:to|on|in|into)\s+(?:my|our|the)\s+calendar\b/i
/** What belongs to a day or a time and to nothing else. It is taken out together with it. */
const BEFORE_DAY = `(?:on|for|from|this|the|coming|starting|beginning|is|are|it's|its|it\\s+is|will\\s+be)`
const BEFORE_TIME = `(?:at|from|around|about|between|starting|beginning|approximately|exactly|is|are|it's|it\\s+is|will\\s+be|@)`

// ---------------------------------------------------------------------------
// Days
// ---------------------------------------------------------------------------

const weekdayAt = (day: string): number => {
  const [y, m, d] = day.split('-').map(Number)
  return weekdayOf(y!, m!, d!)
}
/** This day or the first one after it with that weekday. */
const comingWeekday = (from: string, weekday: number) => addDays(from, (weekday - weekdayAt(from) + 7) % 7)
/** The first day of the calendar week after this one. Weeks begin on Sunday. */
const nextWeek = (today: string) => addDays(today, 7 - weekdayAt(today))
/** The first and the last day of the month of `today`, or of the next one. */
function monthOf(today: string, later: 0 | 1): { first: string; last: string } {
  const [y, m] = today.split('-').map(Number)
  const [year, month] = m! + later > 12 ? [y! + 1, 1] : [y!, m! + later]
  return { first: ymd(year, month, 1), last: ymd(year, month, daysInMonth(year, month)) }
}

/** From this day on, the first one with this number that also is this weekday where one was said: only one is tried then. */
function comingNumber(from: string, number: number, weekday: number | null = null): string | null {
  let [y, m] = from.split('-').map(Number) as [number, number]
  for (let i = 0; i < 12; i++) {
    if (number >= 1 && number <= daysInMonth(y, m) && ymd(y, m, number) >= from) return weekday === null || weekdayOf(y, m, number) === weekday ? ymd(y, m, number) : null
    if (++m > 12) [y, m] = [y + 1, 1]
  }
  return null
}

/**
 * A date without a year is the next one. (On a page, one of the last weeks is taken as over.) A weekday that only fits the
 * last one decides for that: "Sunday, December 20".
 */
function comingDate(match: DateMatch, today: string): { first: string; last: string } | null {
  const near = resolveDate(match, today, { yearHint: null, schoolYear: null })
  const next = near.ok && match.year === null && (near.end ?? near.start) < today ? resolveDate(match, today, { yearHint: Number(near.start.slice(0, 4)) + 1, schoolYear: null }) : near
  const found = next.ok ? next : near
  return found.ok ? { first: found.start, last: found.end ?? found.start } : null
}

/** This year's or the next. */
function comingHoliday(today: string, day: (year: number) => readonly [number, number]): string {
  const year = Number(today.slice(0, 4))
  const at = (y: number) => ymd(y, ...(day(y) as [number, number]))
  return at(year) >= today ? at(year) : at(year + 1)
}

// ---------------------------------------------------------------------------
// The reader
// ---------------------------------------------------------------------------

export function readSpokenEvent(text: string, { today, minute }: SaidWhen): SpokenResult {
  const marks: { mark: Mark; text: string }[] = []
  const put = (mark: Mark, words: string): string => {
    marks.push({ mark, text: words })
    return String.fromCharCode(codeOf(mark.kind) + marks.length - 1)
  }
  const entry = (c: string) => marks[(c.charCodeAt(0) - 0xe000) % BLOCK]!
  const all = <K extends Kind>(s: string, kind: K): { c: string; mark: Extract<Mark, { kind: K }> }[] =>
    [...(s.match(ANY_MARK) ?? [])].map((c) => ({ c, mark: entry(c).mark })).filter((e): e is { c: string; mark: Extract<Mark, { kind: K }> } => e.mark.kind === kind)
  const one = (first: string | null, by: Day['by'], words: string, more: Partial<Day> = {}): string => (first === null ? words : put({ kind: 'day', first, last: first, by, ...more }, words))
  const near = (n: number, words: string) => one(addDays(today, n), 'near', words)

  /** What was not taken, as a title. A name is in it again. */
  const titleOf = (s: string): string => {
    const bare = s
      .replace(re(`(?:(?:^|(?<=[\\s,]))${BEFORE_TIME}\\s+)+(?=[${blockOf('time')}])`), ' ')
      .replace(re(`(?:(?:^|(?<=[\\s,]))${BEFORE_DAY}\\s+)+(?=[${blockOf('day', 'part', 'window', 'wholeDay')}])`), (words, at: number, text: string) => {
        // "Turn the lights on tomorrow": nobody says "on tomorrow", so this "on" belongs to the title.
        const next = entry(text[at + words.length]!).mark
        return next.kind === 'day' && next.by === 'near' && /\bon\s+$/i.test(words) ? words : ' '
      })
      .replace(re(`[\\s,.;:!?]*${M}(?:'s\\b)?[\\s,.;:!?]*`), ' ')
      .replace(ANY_MARK, (c) => entry(c).text)
      .replace(/\s+/g, ' ')
      .replace(/\s+([,.;:!?])/g, '$1')
      .replace(/^[\s\-–,.;:!?]+|[\s\-–,.;:!?]+$/g, '')
    const name = /\p{L}{2}/u.test(bare) && !new RegExp(`^(?:${GOES_ON}\\s*)+$`, 'i').test(bare)
    return name ? bare.charAt(0).toUpperCase() + bare.slice(1) : ''
  }

  let s = text.replace(ANY_MARK, ' ').replace(/[’`´‘]/g, "'").replace(/\s+/g, ' ').trim()
  s = s.replace(FIRST_WORDS, '').replace(CALENDAR, '').replace(/[\s,]+please\s*[.!?]*$/i, '').replace(/[\s.!?]+$/, '')
  const whole = s
  // One way to write it. "1 1/2 hours" would be January 2, and "at 2 1/2 hour massage" is a time and half an hour.
  s = s
    .replace(re(`(\\b(?:at|from)\\s+|@\\s*)?(?:\\b(\\d{1,2})(?:\\s+and)?\\s*)?(?:½|\\b1/2)(?=[\\s-]*(?:hours?|hrs?|days?)\\b)`), (_, lead = '', n = '') => `${lead}${n}${lead && n ? ' ' : ''}½`)
    .replace(/(^|\s)'?til\b/gi, '$1till')
  const unclear = (what: Unclear, rest = ''): SpokenResult => ({ ok: false, what, title: what === 'again' ? '' : titleOf(rest) })
  // "For two nights" and "two Fridays from now" are counted, and not repeated.
  if (REPEATS.test(s.replace(re(`\\b(?!(?:an?|one|1)\\s)${COUNT}\\s+(?:nights|weekends|${WEEKDAY}s)\\b(?!\\s+(?:an?|per|every|each)\\b)`), ' '))) return unclear('repeats', s)

  s = s.replace(re(`\\b${NOT_NUMBERS}(?!\\w)`), (words) => put({ kind: 'name' }, words))
  s = s.replace(re(SCHOOL_DAYS), (words) => put({ kind: 'name', day: true }, words))
  s = takeDays(s)
  s = takeLengths(s)
  s = takeTimes(s)
  s = takeParts(s)
  s = joinTimes(s)
  s = joinDays(s)
  return answer(s)

  // -- the day ---------------------------------------------------------------

  function takeDays(from: string): string {
    // Capitals tell "Wed" and "Mon" from words. "Sat" and "Sun" are too often something else.
    let s = from.replace(/\b(Mon|Tues?|Wed|Thu(?:rs?)?|Fri)\b\.?(?!')/g, (w) => ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][weekdayIndex(w)!]!)

    // Days with a name. They count as the day where nothing else is said, and otherwise belong to the title.
    for (const { words, day } of HOLIDAYS) {
      s = s.replace(re(`\\b(on\\s+)?(${words})(?![\\w'])`), (whole, on: string | undefined, name: string, at: number, text: string) => {
        const after = text.slice(at + whole.length)
        const alone = isEnd(after) && /(?:^|[,\ue000-\uefff])\s*$/.test(text.slice(0, at))
        if (day && (alone || (on !== undefined && (isEnd(after) || nextIs(`(?:${GOES_ON}|${PART})`).test(after))))) return `on ${one(comingHoliday(today, day), 'date', name)}`
        return `${on ?? ''}${put({ kind: 'name', day: true }, name)}`
      })
    }

    // "4 Jan" and "the 4th of Jan". Alone, Jan is somebody.
    s = s.replace(new RegExp(`((?:\\d(?:st|nd|rd|th)?|${ORDINAL})\\s+(?:of\\s+)?)(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\\b\\.?(?!')`, 'g'), (_, day: string, name: string) => `${day}${MONTHS.find((m) => m.startsWith(name.slice(0, 3)))!}`)

    const theMonth = `(?:next\\s+month|this\\s+month|the\\s+month)`
    s = s
      // "The first Monday of February", "the last Friday of the month".
      .replace(re(`\\b(?:the\\s+)?(first|second|third|fourth|1st|2nd|3rd|4th|last)\\s+(${WEEKDAY})\\s+(?:of|in)\\s+(${MONTH}|${theMonth})\\b`), (words, nth: string, name: string, month: string) => {
        const n = /^last$/i.test(nth) ? -1 : ordinalOf(nth)
        const weekday = weekdayIndex(name)!
        const [y, m] = today.split('-').map(Number) as [number, number]
        if (/month$/i.test(month)) {
          const [year, mm] = monthOf(today, /^next/i.test(month) ? 1 : 0).first.split('-').map(Number) as [number, number]
          const found = nthWeekday(year, mm, weekday, n)
          if (found >= today) return one(found, 'date', words)
          // "The month" has only its days that are still to come. One of "this month" that is over stays, and is asked about.
          const [y2, m2] = monthOf(today, 1).first.split('-').map(Number) as [number, number]
          return /^this/i.test(month) ? ' at 99 ' : one(nthWeekday(y2, m2, weekday, n), 'date', words)
        }
        const mm = findDates(`${month} 1`)[0]?.month ?? m
        const soon = nthWeekday(y, mm, weekday, n)
        return one(soon >= today ? soon : nthWeekday(y + 1, mm, weekday, n), 'date', words)
      })
      // Every date with a month in the form "May 3".
      .replace(re(`\\b(?:the\\s+)?(${ORDINAL})\\s+of\\s+(${MONTH})\\b`), (_, day: string, month: string) => `${month} ${ordinalOf(day)}`)
      .replace(re(`\\b(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH})\\b(?!\\s+(?:the\\s+)?(?:\\d|${ORDINAL}))`), (words, day: string, month: string, at: number, text: string) =>
        /\b(?:at|for|from)\s+$/i.test(text.slice(0, at)) && !/of|\d(?:st|nd|rd|th)/i.test(words) ? words : `${month} ${day}`
      )
      .replace(re(`\\b(${MONTH})\\s+(?:the\\s+)?(${ORDINAL})(?!\\w)`), (_, month: string, day: string) => `${month} ${ordinalOf(day)}`)
    for (const d of findDates(s).filter((d) => !d.weekdayOnly).sort((a, b) => b.index - a.index)) {
      const days = comingDate(d, today)
      const words = s.slice(d.index, d.index + d.length)
      // One that does not exist stays, and `leftOver` finds its number.
      if (days) s = `${s.slice(0, d.index)}${put({ kind: 'day', ...days, by: 'date' }, words)}${s.slice(d.index + d.length)}`
      else if (/^\D*\d/.test(words)) s = `${s.slice(0, d.index)} at 99 ${s.slice(d.index + d.length)}`
    }

    // "Friday the 15th": both have to be true.
    s = s.replace(re(`\\b(${WEEKDAY}),?\\s+(?:the\\s+)?(${ORDINAL})${DAY_ENDS}`), (words, name: string, day: string) => {
      const number = ordinalOf(day)
      return one(comingNumber(today, number, weekdayIndex(name)!), 'date', words, { number })
    })
    // "Next Friday the 15th", "next Friday, January 15": the date says which one.
    s = s.replace(re(`\\bnext\\s+(${D})`), (w, c: string) => (nextIs(WEEKDAY).test(entry(c).text) ? c : w))

    const window = (first: string, last: string) => (words: string) => put({ kind: 'window', first, last }, words)
    const saturday = comingWeekday(today, 6)
    const weekend = weekdayAt(today) === 0 ? { first: today, last: today } : { first: saturday, last: addDays(saturday, 1) }
    const thisWeek = nextWeek(today)
    const [month, monthAfter] = [monthOf(today, 0), monthOf(today, 1)]
    s = s
      .replace(re(`\\b(?:the\\s+)?day\\s+after\\s+tomorrow\\b`), (w) => near(2, w))
      .replace(re(`\\bin\\s+(${COUNT})\\s+(day|week|fortnight)s?(?:'\\s+time)?\\b`), (w, n: string, unit: string) => near(numberOf(n) * (/^d/i.test(unit) ? 1 : /^w/i.test(unit) ? 7 : 14), w))
      .replace(re(`\\btonight\\b`), (w) => `${near(0, w)}${put({ kind: 'part', part: 'night' }, '')}`)
      .replace(re(`\\bthis\\s+(${PART})\\b`), (w, part: string) => `${near(0, w)}${put({ kind: 'part', part: partOf(part)! }, '')}`)
      .replace(re(`\\btoday\\b`), (w) => near(0, w))
      .replace(re(`\\btomorrow\\b`), (w) => near(1, w))
      .replace(re(`\\byesterday\\b`), (w) => near(-1, w))
      .replace(re(`\\bnext\\s+(${WEEKDAY})\\b`), (w, name: string) => one(addDays(thisWeek, weekdayIndex(name)!), 'date', w))
      .replace(re(`\\bnext\\s+week\\b`), window(thisWeek, addDays(thisWeek, 6)))
      .replace(re(`\\bthis\\s+week\\b`), window(today, addDays(thisWeek, -1)))
      .replace(re(`\\b(?:this|on\\s+the|over\\s+the|at\\s+the)\\s+weekend\\b`), window(weekend.first, weekend.last))
      .replace(re(`\\bnext\\s+weekend\\b`), window(addDays(saturday, 7), addDays(saturday, 8)))
      // "The 5th of next month", "next month on the 5th".
      .replace(re(`\\b(?:the\\s+)?(${ORDINAL})\\s+of\\s+(next|this|the)\\s+month\\b`), (w, day: string, which: string) => {
        const number = ordinalOf(day)
        return one(comingNumber(/^next/i.test(which) ? monthAfter.first : today, number), 'date', w)
      })
      .replace(re(`\\bnext\\s+month\\b`), window(monthAfter.first, monthAfter.last))
      .replace(re(`\\b(?:later\\s+)?this\\s+month\\b`), window(today, month.last))
      .replace(re(`\\bthis\\s+(?:coming\\s+)?(${WEEKDAY})\\b`), (w, name: string) => one(comingWeekday(today, weekdayIndex(name)!), 'date', w, { weekday: weekdayIndex(name)! }))
      // "The first grade", "the second visit" are no days: a day of the month ends the phrase.
      .replace(re(`\\bthe\\s+(${ORDINAL})${DAY_ENDS}`), (w, day: string) => one(comingNumber(today, ordinalOf(day)), 'number', w, { number: ordinalOf(day) }))
      .replace(re(`(^|,\\s*)(\\d{1,2}(?:st|nd|rd|th))(?=\\s*(?:$|[,\\ue000-\\uefff]))`), (_, before: string, day: string) => `${before}${one(comingNumber(today, ordinalOf(day)), 'number', day, { number: ordinalOf(day) })}`)
      .replace(re(`\\b${WEEKDAY}\\b`), (w) => one(comingWeekday(today, weekdayIndex(w)!), 'weekday', w, { weekday: weekdayIndex(w)! }))
      // "Two weeks from Friday", "a week from now".
      .replace(re(`\\b(${COUNT})\\s+(day|week)s?\\s+from\\s+(?:(${D})|now\\b)`), (w, n: string, unit: string, c: string | undefined, at: number, text: string) => {
        // "For two weeks from Monday" is a length.
        if (/\bfor\s+$/i.test(text.slice(0, at))) return w
        const from = c ? (entry(c).mark as Day) : null
        return from && from.first !== from.last ? w : one(addDays(from?.first ?? today, numberOf(n) * (/^d/i.test(unit) ? 1 : 7)), 'near', w)
      })
    return s
  }

  // -- how long --------------------------------------------------------------

  function takeLengths(from: string): string {
    const HOURS = `(?:hours?|hrs?)`
    const MINUTES = `(?:minutes?|mins?)`
    const HALVES = `\\d{0,2}½`
    const hoursOf = (n: string) => (n.endsWith('½') ? Number(n.slice(0, -1)) + 0.5 : n.includes('.') ? Number(n) : numberOf(n))
    // Three ways to say it: the hours with what follows them, half an hour, and minutes.
    const LENGTH = `(?:(${COUNT}|\\d{1,2}\\.\\d{1,2}|${HALVES})(\\s+and\\s+a\\s+half)?\\s*${HOURS}(?:(\\s+and\\s+a\\s+half)|(?:\\s+and)?\\s+(${COUNT})\\s*${MINUTES}|\\s+and\\s+(a\\s+quarter))?|(half\\s+an?\\s+hour|an?\\s+half[- ]hour)|(${COUNT})\\s*${MINUTES})(?!\\w)`
    const minutesIn = (n?: string, a?: string, b?: string, m?: string, quarter?: string, half?: string, alone?: string): number =>
      half ? 30 : alone ? numberOf(alone) : hoursOf(n!) * HOUR_MINUTES + (a || b ? 30 : quarter ? 15 : m ? numberOf(m) : 0)
    type Groups = [string?, string?, string?, string?, string?, string?, string?]
    const long = (minutes: number, words: string) => (minutes > 0 && minutes <= DAY_MINUTES && Number.isInteger(minutes) ? put({ kind: 'length', minutes, days: 0 }, words) : words)
    const later = (w: string, g: Groups) => {
      const minutes = minutesIn(...g)
      return Number.isInteger(minutes) ? put({ kind: 'time', min: minute + minutes, open: false, end: null, exact: true }, w) : w
    }
    const groups = (rest: unknown[]) => rest.slice(0, 7) as Groups
    return (
      from
        .replace(re(`\\bin\\s+(?:about\\s+)?${LENGTH}`), (w, ...g: unknown[]) => later(w, groups(g)))
        .replace(re(`\\b${LENGTH}\\s+from\\s+now\\b`), (w, ...g: unknown[]) => later(w, groups(g)))
        .replace(re(`\\bfor\\s+${LENGTH}`), (w, ...g: unknown[]) => long(minutesIn(...groups(g)), w))
        .replace(re(`\\bfor\\s+(${COUNT})\\s+(day|night|week)s?\\b`), (w, n: string, unit: string) => {
          // Two nights are three days.
          const days = numberOf(n) * (/^w/i.test(unit) ? 7 : 1) + (/^n/i.test(unit) ? 1 : 0)
          return days > 0 && days <= MAX_DAYS ? put({ kind: 'length', minutes: 0, days }, w) : w
        })
        // "A two hour meeting": its length, and these words stay in the title.
        .replace(re(`(?<![\\w.,/½])(${COUNT}|${HALVES}(?=.hour))([- ])(hour|minute|day|night|week|month|year)(?=\\s+[a-z])`), (w, n: string, _, unit: string, at: number, text: string) => {
          // "With a 30 minute break": that is not how long it is.
          if (/^an?$/i.test(n) || !isWord(text.slice(at + w.length)) || /\b(?:with|after|before|during|and|plus)\s+(?:an?\s+|the\s+)?$/i.test(text.slice(0, at))) return w
          const count = hoursOf(n)
          const next = (words: string) => new RegExp(`^\\s+${words}`, 'i').test(text.slice(at + w.length))
          const days = /^d/i.test(unit) ? count : /^n/i.test(unit) ? count + 1 : /^w/i.test(unit) ? count * 7 : 0
          const minutes = /^h/i.test(unit) ? count * HOUR_MINUTES : /^mi/i.test(unit) ? count : 0
          // "6 month checkup", "20 week scan": only a name.
          if (/^(?:mo|y)/i.test(unit) || days > MAX_DAYS || (days > 0 && next(CHECKS))) return put({ kind: 'name' }, w)
          if (minutes > DAY_MINUTES || (/^w/i.test(unit) && !next(TRIPS))) return w
          return `${put({ kind: 'name' }, w)}${put({ kind: 'length', minutes, days }, '')}`
        })
        .replace(re(`\\b(?:for\\s+)?(?:all|the\\s+whole|the\\s+entire)[- ]day\\b(?:\\s+long)?`), (w) => put({ kind: 'wholeDay' }, w))
    )
  }

  // -- the time --------------------------------------------------------------

  /**
   * A bare number is a time after "at" and the like, as the other end of a range, or alone after a day or a comma. It is
   * none in a name or an address: "at Two Sisters", "at 12 Oak Street".
   */
  function takeTimes(from: string): string {
    const lead = new RegExp(`(?:^|[^\\w'])(?:at|from|between|around|about|starting|beginning|approximately|exactly|@)\\s*$`, 'i')
    const second = new RegExp(`(?:${T}\\s*(?:to|until|till|-|–)|\\bbetween\\s+${T}\\s+and)\\s*$`, 'i')
    const until = /\b(?:until|till)\s+$/i
    const alone = new RegExp(`(?:^|[,${WHEN}])\\s*$`)
    const range = new RegExp(`^\\s*(?:to|until|till|-|–)\\s*${CLOCK}`, 'i')
    const noTitleYet = (before: string) => !/\p{L}/u.test(before.replace(new RegExp(`(?:${BEFORE_TIME}|${BEFORE_DAY})\\s|${M}`, 'gi'), ' ').replace(/\b(?:at|from|to|until|till|between|and|on)\s*$/i, ''))
    const find = re(CLOCK)
    let s = from
    for (let at = 0; ; ) {
      find.lastIndex = at
      const m = find.exec(s)
      if (!m) return s
      const [found, time, unit, part] = m as unknown as [string, string, string, string]
      const [before, after] = [s.slice(0, m.index), s.slice(m.index + found.length)]
      at = m.index + 1
      if (/[\w:.'/]$/.test(before) || (/-$/.test(before) && !second.test(before))) continue
      // A telephone number.
      if (/^\d{3,4}$/.test(time) && /^-\d/.test(after)) continue
      // "From four to five" and "at 7 to 8" are two times. "At ten to three" is one.
      const pair = /^(?!(?:half|an?|quarter)\b)(\S+)\s+(?:to|till)\s/i.exec(time)
      const clock = pair && !/\bat\s+(?:about\s+|around\s+)?$/i.test(before) ? null : readClock(time, unit, part)
      if (!clock) {
        const first = pair && (lead.test(before) || alone.test(before) || noTitleYet(before)) ? readClock(pair[1]!, '', '') : null
        if (first) s = `${before}${put({ kind: 'time', ...first, end: null }, pair![1]!)}${s.slice(m.index + pair![1]!.length)}`
        continue
      }
      const following = part ? '' : after
      const placed = (): boolean => {
        if (lead.test(before)) {
          if (!isWord(following)) return !nextIs(UNIT).test(following)
          const digits = /^\d/.test(time)
          if (streetLike(`${time}${following.split(/[,\ue000-\uefff]/)[0]}`)) return false
          if (!digits && /^[A-Z]/.test(time) && /^\s*[A-Z]/.test(following)) return false
          return noTitleYet(before)
        }
        if (second.test(before) || until.test(before)) return isEnd(following) || (nextIs(GOES_ON).test(following) && !nextIs(UNIT).test(following)) || (isWord(following) && noTitleYet(before))
        return alone.test(before) && (isEnd(following) || range.test(following))
      }
      if (/midnight|noon|midday/i.test(time) ? isWord(following) && !lead.test(before) && !second.test(before) : !isTimeAlone(time, unit, part) && !placed()) continue
      s = `${before}${put({ kind: 'time', ...clock, end: null }, found)}${after.replace(/^\s+(?:sharp|exactly)\b/i, '')}`
    }
  }

  /** What is left of "in the evening" and the like, beside a day or alone. */
  function takeParts(from: string): string {
    const part = (words: string) => put({ kind: 'part', part: partOf(words)! }, words)
    return from
      .replace(re(`\\b(?:the\\s+)?(${PART})\\s+of\\s+(?:the\\s+)?(${D})`), (_, p: string, day: string) => `${day}${part(p)}`)
      .replace(re(`(${D}(?:'s)?),?\\s+(?:in\\s+the\\s+)?(?:early\\s+|late\\s+)?(${PART})\\b`), (_, day: string, p: string) => `${day}${part(p)}`)
      .replace(re(`\\b(?:early\\s+|late\\s+)?(?:in\\s+the\\s+(?:early\\s+|late\\s+)?${PART}|at\\s+night)\\b`), part)
      .replace(re(`(,\\s*)(${PART})(?=\\s*(?:$|[,${WHEN}]))`), (_, before: string, p: string) => `${before}${part(p)}`)
  }

  function joinTimes(from: string): string {
    const time = (c: string) => entry(c).mark as Time
    const join = (w: string, a: string, b: string): string => {
      const [start, end] = [time(a), time(b)]
      return start.end || end.end || start.exact || end.exact ? w : put({ ...start, end }, w)
    }
    let s = from
      .replace(re(`\\bbetween\\s+(${T})\\s+and\\s+(${T})`), (w, a: string, b: string) => join(w, a, b))
      .replace(re(`(${T})\\s*(?:to|until|till|-|–)\\s*(${T})`), (w, a: string, b: string) => join(w, a, b))
    // "At three tomorrow until five".
    const until = new RegExp(`\\b(?:until|till)\\s+(${T})`, 'i').exec(s)
    const times = all(s, 'time')
    if (until && times.length === 2 && times[0]!.c !== until[1] && !times[0]!.mark.end) {
      const both = join('', times[0]!.c, until[1]!)
      if (both) s = s.replace(until[0], '').replace(times[0]!.c, both)
    }
    return s
  }

  // -- all of it -------------------------------------------------------------

  function joinDays(from: string): string {
    const day = (c: string) => entry(c).mark as Day
    let s = from
    // In "next week", a Friday is that week's, and a 5th is the one in "next month".
    const windows = all(s, 'window')
    if (windows.length === 1) {
      const { c, mark } = windows[0]!
      let fits = false
      const inside = s.replace(re(D!), (d) => {
        const was = day(d)
        const first = was.by === 'weekday' ? comingWeekday(mark.first, was.weekday!) : was.by === 'number' ? comingNumber(mark.first, was.number!) : was.first
        if (first === null || first < mark.first || first > mark.last || was.first !== was.last) return d
        fits = true
        return put({ ...was, first, last: first, by: 'date' }, entry(d).text)
      })
      if (fits) s = inside.replace(new RegExp(`(?:\\bon\\s+)?${c}(?:'s)?`), ' ').replace(/\s+/g, ' ')
    }

    const same = (a: Day, b: Day) => a.first === b.first && a.last === b.last
    s = s
      .replace(re(`(${D})\\s*${TO}\\s*(${D})`), (w, a: string, b: string) => {
        const [start, end] = [day(a), day(b)]
        // "From Friday to Monday": the Monday after that Friday, not the one before it.
        const last = end.by === 'weekday' ? comingWeekday(start.first, end.weekday!) : end.by === 'number' ? comingNumber(start.first, end.number!) : end.last
        const ok = last !== null && start.first === start.last && last > start.first && daysBetween(start.first, last) < MAX_DAYS
        return ok ? put({ kind: 'day', first: start.first, last, by: 'date' }, w) : w
      })
      // "Saturday and Sunday" is a weekend. "Tuesday and Thursday" are two events.
      .replace(re(`(${D})\\s+and\\s+(${D})(?!'s)`), (w, a: string, b: string) => {
        const [start, end] = [day(a), day(b)]
        const last = end.by === 'weekday' ? comingWeekday(start.first, end.weekday!) : end.last
        return start.first === start.last && last === addDays(start.first, 1) ? put({ kind: 'day', first: start.first, last, by: 'date' }, w) : w
      })
      // "The 5th, Tuesday", "January 5, a Tuesday".
      .replace(re(`(${D})[\\s,]+(?:an?\\s+)?(on\\s+)?(${D})`), (w, a: string, on: string | undefined, b: string) => {
        const [x, y] = [day(a), day(b)]
        // "Taco Tuesday on January 5" is the name of an event.
        if (on && y.by !== 'weekday') return w
        const [named, dated] = x.by === 'weekday' ? [x, y] : [y, x]
        const fits = same(x, y) || (named.by === 'weekday' && dated.by !== 'near' && dated.first === dated.last && weekdayAt(dated.first) === named.weekday)
        return fits ? put({ ...dated }, w) : w
      })

    // A day in the title beside the day that is meant: "Monday meeting on Tuesday", "Taco Tuesday on January 5".
    const days = all(s, 'day')
    if (days.length > 1) {
      for (const { c, mark } of days) {
        const at = s.indexOf(c)
        const others = all(s, 'day').filter((d) => d.c !== c)
        if (mark.by !== 'weekday' || others.length === 0) continue
        const matches = !/\b(?:and|or)\s+$/i.test(s.slice(0, at)) && others.every((o) => o.mark.first === o.mark.last && weekdayAt(o.mark.first) === mark.weekday && o.mark.by === 'date')
        const attribute = /^\s*$/.test(s.slice(0, at)) && isWord(s.slice(at + 1)) && !/^'s/.test(s.slice(at + 1)) && !nextIs(PART).test(s.slice(at + 1))
        const named = re(NAMED_DAYS).test(`${s.slice(0, at)}${entry(c).text}${s.slice(at + 1)}`)
        if (matches || attribute || named) s = s.replace(c, put({ kind: 'name' }, entry(c).text))
      }
    }
    // The only day is part of a name: it is the day, and the name keeps it.
    const only = all(s, 'day')
    if (only.length === 1 && only[0]!.mark.by === 'weekday') {
      const { c } = only[0]!
      const named = s.replace(c, entry(c).text)
      if (re(`\\b${NAMED_DAYS}\\b`).test(named)) s = `${s.replace(c, put({ kind: 'name' }, entry(c).text))} ${c}`
    }
    // "Fourth of July picnic at noon": these words are a day by themselves.
    if (all(s, 'day').length === 0 && all(s, 'window').length === 0) {
      const names = all(s, 'name').map(({ c }) => ({ c, holiday: HOLIDAYS.find((h) => h.own && h.day && new RegExp(`^(?:${h.words})$`, 'i').test(entry(c).text)) }))
      const holidays = names.filter((n) => n.holiday)
      if (holidays.length === 1 && !new RegExp(`\\b(?:${RELATED}|around|near)\\s+(?:the\\s+)?${holidays[0]!.c}`, 'i').test(s)) s = `${s} ${one(comingHoliday(today, holidays[0]!.holiday!.day!), 'date', '')}`
    }
    return s
  }

  function answer(s: string): SpokenResult {
    const [days, times, parts, lengths, windows] = [all(s, 'day'), all(s, 'time'), all(s, 'part'), all(s, 'length'), all(s, 'window')]
    const wholeDay = all(s, 'wholeDay').length > 0
    const left = leftOver(s, { day: days[0]?.mark ?? null, dayOpen: windows.length > 0, dayName: all(s, 'name').some((n) => n.mark.day), time: times.length > 0 || wholeDay })
    if (left === 'repeats') return unclear('repeats', whole)
    const names = new Set(parts.map((p) => p.mark.part))
    const same = days.every((d) => d.mark.first === days[0]!.mark.first && d.mark.last === days[0]!.mark.last)
    if (left === 'again' || !same || times.length > 1 || names.size > 1 || lengths.length > 1 || (days.length > 0 && windows.length > 0) || windows.length > 1) return unclear('again')

    const [time, part, length] = [times[0]?.mark ?? null, parts[0]?.mark.part ?? null, lengths[0]?.mark ?? null]
    if (time?.bad || time?.end?.bad) return unclear('again')
    if (wholeDay && (time || part || (length && length.minutes > 0))) return unclear('again')
    if (left === 'day') return unclear('day', s)

    const day = days[0]?.mark ?? null
    const title = titleOf(s)
    // "In two hours".
    if (time?.exact) {
      if (part || (day && (day.first !== today || day.last !== today)) || (length && length.days > 0)) return unclear('again')
      return title === '' ? unclear('title') : timed(title, today, time.min, time.min + (length?.minutes ?? HOUR_MINUTES), length !== null)
    }

    if (!time) {
      if (!day) return unclear('day', s)
      if (part || (length && length.minutes > 0) || left === 'time') return unclear('time', s)
      if (title === '') return unclear('title')
      if (length && day.first !== day.last) return unclear('again')
      return { ok: true, event: allDayEvent(title, day.first, length ? addDays(day.first, length.days - 1) : day.last), endSaid: true }
    }
    // Whether each day has that time cannot be known.
    if ((day && day.first !== day.last) || (length && (length.days > 0 || time.end))) return unclear('again')

    const span = inMinutes(time, part, title, day)
    if (!span) return unclear('again')
    let { start, end } = span
    let first = day?.first ?? today
    // The midnight of New Year's Eve is the one that ends it.
    if (time.min === 0 && !time.open && !part && days.some((d) => /\beve\b/i.test(entry(d.c).text))) {
      ;[start, end] = [start + DAY_MINUTES, end === null ? null : end + DAY_MINUTES]
    }
    if (first === today && start <= minute) {
      // The midnight that is still to come, and "on Tuesday at nine", said on a Tuesday at ten.
      const midnight = time.min === 0 && !time.open && !part && (!day || day.by === 'near')
      if (midnight) [start, end] = [start + DAY_MINUTES, end === null ? null : end + DAY_MINUTES]
      else if (!day) return unclear('day', s)
      else if (day.by === 'weekday') first = addDays(today, 7)
    }
    if (title === '') return unclear('title')
    return timed(title, first, start, end ?? start + (length?.minutes ?? HOUR_MINUTES), end !== null || length !== null)
  }

  /** The start and the end in minutes of the day that was said. null when they do not fit each other or the part of the day. */
  function inMinutes(time: Time, part: PartName | null, title: string, day: Day | null): { start: number; end: number | null } | null {
    const { end } = time
    // For a weekday the other half of today is not tried: "on Tuesday at nine" is then the next Tuesday.
    const now = day === null || (day.first === today && day.by !== 'weekday') ? minute : null
    let start: number | null
    // Only the end says the half of the day ("from 11 to 1 PM"): the last such time before it.
    if (time.open && end && !end.open) {
      const last = end.min === 0 ? DAY_MINUTES : end.min
      start = [time.min + HALF_DAY, time.min].find((t) => t < last) ?? time.min + HALF_DAY
      if (part && timeInPart({ min: start, open: false }, part) === null) return null
      if (part === 'night' && start < 5 * HOUR_MINUTES) start += DAY_MINUTES
    } else start = part ? timeInPart(time, part) : time.open ? half(time.min, title, now) : time.min
    // Said shortly after midnight, "tonight at two" is still to come today.
    if (start !== null && day?.by === 'near' && day.first === today && part === 'night' && start - DAY_MINUTES > minute && minute < 5 * HOUR_MINUTES) start -= DAY_MINUTES
    if (start === null) return null
    if (!end) return { start, end: null }
    // The first such time after the start.
    let last = end.min
    while (last <= start) last += end.open ? HALF_DAY : DAY_MINUTES
    return last - start > MAX_SPAN ? null : { start, end: last }
  }
}

function timed(title: string, day: string, start: number, end: number, endSaid: boolean): SpokenResult {
  const wall = (minutes: number): string => {
    const over = Math.floor(minutes / DAY_MINUTES)
    const left = minutes - over * DAY_MINUTES
    const two = (n: number) => String(n).padStart(2, '0')
    return `${addDays(day, over)}T${two(Math.floor(left / HOUR_MINUTES))}:${two(left % HOUR_MINUTES)}:00`
  }
  return { ok: true, event: { title, start: wall(start), end: wall(end), allDay: false }, endSaid }
}

/** Words of a title that tell the half of the day. */
const LATE = /\b(?:dinner|supper|evening|night|bedtime)\b/i
const EARLY = /\b(?:breakfast|brunch|morning)\b/i

/**
 * THE RULE FOR MORNING AND AFTERNOON, for an hour from 1 to 12 that was said without either and without a part of the day:
 * 1. A word of the title decides ("dinner at seven", "breakfast at six"; a breakfast is not before four). At twelve, a
 *    title with "night" is not clear.
 * 2. Else 7 to 11 is in the morning, and 12 and 1 to 6 are noon and the afternoon.
 * 3. Today, when that time is over and the other half of the day is still ahead, it is the other half.
 */
function half(early: number, title: string, now: number | null): number | null {
  const late = early + HALF_DAY
  const hour = Math.floor(early / HOUR_MINUTES)
  if (EARLY.test(title) && hour >= 4) return early
  if (LATE.test(title) && !EARLY.test(title)) return hour === 0 && /\bnight\b/i.test(title) ? null : late
  const usual = hour >= 7 ? early : late
  if (now === null || usual > now) return usual
  return usual === early && late > now ? late : usual
}

// ---------------------------------------------------------------------------
// What is left
// ---------------------------------------------------------------------------

const BESIDE = '(?:at|for|from|to|until|till|on|in|by|before|after|around|about|since|between|through|thru|and|or|not|no|plus)'
const MEAL = /\b(?:breakfast|brunch|lunch|dinner|supper|table|reservation|picnic|drinks|coffee|tea)\b/i
const has = (s: string, ...sources: string[]) => new RegExp(sources.join('|'), 'i').test(s)

/**
 * THE GUARD. `s` is the text with its marks. It knows no phrase by its meaning: it only sees that a word about time was not
 * used. `day` and `time`: only that is missing, so a short answer is enough. `dayName`: "Christmas" is in the title.
 */
function leftOver(s: string, { day, dayOpen, dayName, time }: { day: Day | null; dayOpen: boolean; dayName: boolean; time: boolean }): 'repeats' | 'again' | 'day' | 'time' | null {
  // "Daily standup tomorrow" is a name. "Trash weekly on Monday" and "Weekly trash on Monday" are not one event.
  for (const m of s.matchAll(re(`\\b${REPEATED}\\b`))) {
    const before = s.slice(0, m.index)
    const inName = isWord(s.slice(m.index! + m[0].length)) && new RegExp(`(?:^|${M}[\\s,]*|\\b(?:the|a|an|my|our)\\s+)$`, 'i').test(before)
    const often = !/^(?:monthly|quarterly|yearly)$/i.test(m[0])
    if (!inName || !day || (often && day.by === 'weekday')) return 'repeats'
  }

  const number = `(?:${NUMBER}|${ORDINAL}|half|several|a\\s+few|a\\s+couple(?:\\s+of)?)`
  if (
    has(
      s,
      // Beside a mark: "by Friday", "Thursday or", "a week on Friday", "after next", "not Thursday", "last Friday".
      `(?:^|[\\s,])${RELATED}\\s+(?:the\\s+|this\\s+)?${M}(?!'s)`,
      `${M}\\s*,?\\s*(?:or|until|till|through|thru|ago|later|earlier|early|late|week|and\\s+(?:on|at)|to\\s+(?:the\\s+)?${number})(?![\\w'])`,
      `\\b(?:late|later|earlier|early|week|the\\s+following|a\\s+week\\s+on|sometime|no\\s+wait|wait|sorry|actually|i\\s+mean)\\s+(?:on\\s+)?${M}`,
      `${M}\\s*,?\\s*(?:no\\s+wait|wait|sorry|actually|i\\s+mean|and\\s+${M})`,
      // "Friday the 15th dentist": the number was not used.
      `${D}\\s*,?\\s*the\\s+${ORDINAL}(?!\\w)`,
      // "The third Thursday" of which month? "Emma's first Friday" is only a name for it.
      `(?<!'s\\s)\\b(?:first|second|third|fourth|fifth|[1-5](?:st|nd|rd|th))\\s+${D}`,
      // Between marks: "at 3 and 30", "tomorrow 3 people".
      `${M}\\s*(?:and\\s+)?${number}(?=\\s*(?:$|[,.;!?\\ue000-\\uefff-]|(?:${GOES_ON}|${UNIT}|${NUMBER})\\b))`,
      `${M}\\s*(?:and|&)\\s+(?:an?\\s+)?(?:half|quarter)\\b`,
      `${M}\\s*(?:after|before)\\s+(?:the\\s+)?[${blockOf('name')}]`,
      `\\b(?:all|whole|entire)\\s+${M}`,
      `${D}\\s*(?:and|or|,)\\s*(?:the\\s+)?(?:${ORDINAL})(?!\\w)`,
      // The end alone, or how a day is filled: "ending at 5", "the whole week", "first thing", "at the latest".
      `\\b(?:ending|finishing)\\s+(?:at\\s+|on\\s+|by\\s+|around\\s+)?${M}`,
      `\\b(?:all|whole|entire)\\s+(?:${LONG}|${PART})s?\\b`,
      `\\bfirst\\s+thing\\b|\\bend\\s+of\\s+(?:the\\s+)?day\\b|\\bthe\\s+${LONG}\\s+(?:after|before)\\b|\\b(?:no|not)\\s+(?:later|earlier|sooner)\\s+than\\b|\\bat\\s+the\\s+(?:latest|earliest)\\b|\\b[ap]\\.m\\b|\\bpm\\b|\\d\\s?ish\\b`,
      `\\b(?:in|during)\\s+${ONLY_MONTH}\\b`,
      // A time in another zone.
      `${T}\\s*,?\\s*(?:(?:[a-z]+\\s+){1,2}time\\b|(?:eastern|central|mountain|pacific|e[sd]?t|c[sd]t|m[sd]t|p[sd]?t|gmt|utc)\\b)`,
      // Words that nobody can place.
      `\\b(?:until|till)\\b|\\bafter\\s+next\\b|\\bfrom\\s+now\\b|\\b(?:sometime|someday|eventually|asap|overmorrow)\\b|(?:^|\\s)(?:now|later|soon|shortly)\\s*(?:(?:at|on)\\s+)?(?:$|[,.;!?\\ue000-\\uefff])`,
      `\\b(?:next|this|last|following|coming|previous)\\s+(?:${LONG}|spring|summer|fall|autumn|winter|${MONTH})\\b`,
      `\\b(?:on|for|during|over|by|in|end\\s+of|beginning\\s+of|middle\\s+of)\\s+the\\s+(?:${UNIT}|following)\\b`,
      `\\b(?:an?|half|${number})[\\s-]+(?:${LONG}|hour|minute|second)s?\\b(?!\\s+(?:old|of\\s+school))`,
      `\\b(?:an?|${number})\\s+(?:mins?|hrs?|${WEEKDAY}s?)\\b`,
      `\\b${UNIT}\\s+(?:later|earlier|ago)\\b`,
      `\\bthe\\s+\\d+(?:st|nd|rd|th)\\s*(?:$|[,.;!?\\ue000-\\uefff])`,
      `\\d\\s?[:.]\\s?\\d`,
      // A length as it is written: "¾ hour", "2hrs", "for 1 h".
      `[¼-¾⅐-⅟]|\\d\\s?/\\s?\\d|\\d(?:hrs?|hours?|mins?|minutes?)\\b|\\bfor\\s+\\d+\\s?h(?![a-z])`,
      `\\d\\s*[ap]\\.?m\\b`,
      `${M}\\s*,?\\s*(?:in\\s+the\\s+)?(?:[ap]\\.?\\s?m\\b|${PART}\\s*(?:$|[,.;!?\\ue000-\\uefff]))`,
      `\\b(?:in|by|during|until|since)\\s+(?:${MONTH}|(?:the\\s+)?(?:spring|summer|fall|autumn|winter))\\s*(?:(?:at|on|from)\\s+)?(?:$|[,.;!?\\ue000-\\uefff])`,
      `\\b(?:mid|early|late)[- ]${MONTH}\\b|\\b${ONLY_MONTH}\\s+(?:the\\s+)?${number}(?!\\w)|\\b\\d+\\s+${ONLY_MONTH}\\b`
    )
  ) {
    return 'again'
  }
  if (numbersLeft(s, time)) return 'again'

  if (dayOpen) return 'day'
  // With a time and no day, today is meant. Not when the words speak of a day that was not understood.
  if (!day && time && (has(s, `(?:^|\\s)(?:on|over|during)\\s`, `\\b(?:${UNIT}|${ONLY_MONTH}|weekend)\\b`) || dayName)) return 'day'
  // "At lunchtime", "after school": a time, but which one?
  if (!time && has(s, `\\b(?:noon|midday|midnight|lunch\\s?time|dinner\\s?time|breakfast\\s?time|sunrise|sunset|dawn|dusk|daybreak)\\b`, `\\b(?:after|before)\\s+(?:school|work|lunch|dinner|breakfast|supper|practice|church|class|bed(?:time)?)\\b`)) return 'time'
  return null
}

/** A number beside "at", "for", "until" and the like that is neither a time nor clearly part of a name. */
function numbersLeft(s: string, time: boolean): boolean {
  const number = `(?:the\\s+)?(?:${NUMBER}|${ORDINAL})`
  // "Practice 4 to 6 tomorrow". With a time beside it, "Chapter 3 to 5 test" is a name.
  const hour = `(?:${NUMBER})(?!\\s*(?:st|nd|rd|th)\\b)`
  if (!time && has(s, `\\b${hour}\\s*(?:to|-|–)\\s*${hour}(?![\\w])`)) return true
  for (const m of s.matchAll(re(`(?:^|[\\s,(])(${BESIDE}|half)\\s+(${number})(?![\\w'])`))) {
    const [word, said] = [m[1]!.toLowerCase(), m[2]!]
    const after = s.slice(m.index! + m[0].length)
    const place = /^(?:at|from|until|till|by|before|after|around|since|between|half)$/.test(word)
    if (!isWord(after)) {
      // "Dinner for two".
      if (word === 'for' && MEAL.test(s) && !nextIs(UNIT).test(after)) continue
      return true
    }
    const name = (/^[A-Z]/.test(said) && /^\s*[A-Z]/.test(after)) || streetLike(`${said}${after.split(/[,\ue000-\uefff]/)[0]}`)
    if (/^(?:until|till|by|before|after|since)$/.test(word) && !name) return true
    // "Party at 7 Oak" with a time is a place. "Friday at 6 lands at 9" are two times.
    const oneMore = /^\s*\p{Ll}/u.test(after) || new RegExp(`${M}$`).test(s.slice(0, m.index))
    if (place && !name && (!time || oneMore)) return true
  }
  return false
}

export const allDayEvent = (title: string, first: string, last: string): EventDraft => ({ title, start: `${first}T00:00:00`, end: `${last}T23:59:59`, allDay: true })

/** Whether 'YYYY-MM-DD' is a real day. */
export const isDay = (day: string): boolean => {
  const [y, m, d] = day.split('-').map(Number)
  return /^\d{4}-\d\d-\d\d$/.test(day) && isValidYmd(y!, m!, d!)
}
