/** Numbers and clock times in the words of a person, for ./spoken-event.ts. Pure. */

export const HOUR_MINUTES = 60
export const HALF_DAY = 12 * HOUR_MINUTES
export const DAY_MINUTES = 24 * HOUR_MINUTES

const SMALL = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const ORDINALS = [
  'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth',
  'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth', 'twenty first', 'twenty second', 'twenty third', 'twenty fourth', 'twenty fifth',
  'twenty sixth', 'twenty seventh', 'twenty eighth', 'twenty ninth', 'thirtieth', 'thirty first',
]
/** The words for 1 to 99. */
const NUMBERS = new Map<string, number>([
  ...SMALL.map((w, i) => [w, i + 1] as const),
  ...TENS.flatMap((w, i) => [[w, (i + 2) * 10] as const, ...SMALL.slice(0, 9).map((s, n) => [`${w} ${s}`, (i + 2) * 10 + n + 1] as const)]),
])

/** The longest first, so that "twenty first" is not read as "twenty". */
const anyOf = (words: readonly string[]) => [...words].sort((a, b) => b.length - a.length).map((w) => w.replace(' ', '[- ]')).join('|')
const wordsFrom = (least: number, most: number) => anyOf([...NUMBERS].filter(([, n]) => n >= least && n <= most).map(([w]) => w))

export const re = (source: string) => new RegExp(source, 'gi')
const plain = (word: string) => word.toLowerCase().replace(/[-\s]+/g, ' ').trim()

// Sources of regular expressions. Each stands for a whole word where it is used.
export const NUMBER = `(?:${wordsFrom(1, 99)}|\\d+)`
export const COUNT = `(?:an?|${wordsFrom(1, 99)}|\\d{1,3})`
export const ORDINAL = `(?:${anyOf(ORDINALS)}|\\d{1,2}(?:st|nd|rd|th))`
export const PART = '(?:morning|afternoon|evening|night)'
const HOUR = `(?:${wordsFrom(1, 12)}|[01]?\\d|2[0-3])`
const MINUTE_WORDS = wordsFrom(10, 59)
const MERIDIEM = '[ap]\\.?\\s?m\\b\\.?'
/** "in the evening", "at night": part of the time in front of it. */
const ITS_PART = `(?:in\\s+the\\s+${PART}|at\\s+night|${PART}(?!\\s+[a-z]))`

export const numberOf = (word: string): number => (/^an?$/i.test(word) ? 1 : /^\d/.test(word) ? parseInt(word, 10) : NUMBERS.get(plain(word)) ?? NaN)
export const ordinalOf = (word: string): number => (/^\d/.test(word) ? parseInt(word, 10) : ORDINALS.indexOf(plain(word)) + 1)

// ---------------------------------------------------------------------------
// The clock
// ---------------------------------------------------------------------------

export interface Clock {
  /** Minutes since midnight. For an open one, the morning of the two. */
  min: number
  /** Morning or afternoon was not said. */
  open: boolean
  /** Nobody can know what this time is. */
  bad?: boolean
}

/** "half past", "a quarter to", "ten past". The words "five of four" are a time only after "at". */
const PAST = `(?:half\\s+past|(?:an?\\s+)?quarter\\s+(?:past|after|to|of|before|till)|(?:${wordsFrom(1, 59)}|[1-5]?\\d)(?:\\s+minutes)?\\s+(?:past|after|to|before|till|of))\\s+${HOUR}`
/** The most exact first. "3-4" is not 3:04, and "3 to 4" is no time by itself unless it stands after "at". */
const TIME = `(?:(?:12(?::00)?|twelve)\\s+)?(?:noon|midday|midnight)|${PAST}|${HOUR}\\s?[:.]\\s?[0-5]\\d|${HOUR}\\s+(?:oh|o)[- ](?:${wordsFrom(1, 9)}|[1-9])|(?:${wordsFrom(1, 12)})[- ](?:${MINUTE_WORDS})|\\d{1,2}\\s+[0-5]\\d|[0-2]?\\d[0-5]\\d|${HOUR}`
/** Finds the times one after another. Whether each one is meant as a time depends on what stands around it. */
export const CLOCK = `(${TIME})((?:\\s*o'?\\s?clock|\\s+hours(?=\\W|$))?(?:\\s?ish\\b)?(?:\\s*${MERIDIEM})?)((?:,?\\s+${ITS_PART})?)(?![\\w:'/]|[.]\\d|-(?!\\d)\\w)`

/** These words are a time wherever they stand. A bare "3" or "three fifteen" is one only in some places. */
export const isTimeAlone = (time: string, unit: string, part: string): boolean =>
  part !== '' || /clock|[ap]\.?\s?m/i.test(unit) || /^(?:half|(?:an?\s+)?quarter)\b/i.test(time) || /^\d{1,2}\s?:/.test(time) || /noon|midday|midnight/i.test(time)

/** The minutes of a time in words, before anything is known about the half of the day. null when it is none. */
function said(time: string): { hour: number; minute: number; day24: boolean; bad?: boolean } | null {
  const past = /^(half\s+past|(?:an?\s+)?quarter\s+(past|after|to|of|before|till)|(.+?)(?:\s+minutes)?\s+(past|after|to|before|till|of))\s+(\S+)$/i.exec(time)
  if (past) {
    const hour = numberOf(past[5]!)
    const side = past[2] ?? past[4] ?? 'past'
    const minutes = past[3] ? numberOf(past[3]) : /^half/i.test(time) ? 30 : 15
    if (!(minutes > 0 && minutes < HOUR_MINUTES) || !(hour >= 1 && hour < 13)) return null
    // "At three to four" is a range. Nobody says it for 3:57.
    if (minutes % 5 !== 0 && !/minutes/i.test(time)) return null
    // "At 5 to 6": five minutes before six, or from five to six.
    const bad = /^\d/.test(time) && /^(?:to|till)$/i.test(side) && minutes <= 12
    return /^(?:past|after)$/i.test(side) ? { hour, minute: minutes, day24: false } : { hour: hour === 1 ? 12 : hour - 1, minute: HOUR_MINUTES - minutes, day24: false, bad }
  }
  const digits = /^(\d{1,2})(?:\s?[:.]\s?|\s+)?([0-5]\d)$/.exec(time)
  // "03:00" and "0900" are written for a clock of 24 hours.
  if (digits) return { hour: Number(digits[1]), minute: Number(digits[2]), day24: digits[1]!.length === 2 && digits[1]!.startsWith('0') }
  const oh = /^(\S+)\s+oh?[- ](\S+)$/i.exec(time)
  if (oh) return { hour: numberOf(oh[1]!), minute: numberOf(oh[2]!), day24: false }
  if (/^\d+$/.test(time)) return { hour: Number(time), minute: 0, day24: false }
  const [first, ...rest] = plain(time).split(' ')
  return { hour: NUMBERS.get(first!) ?? NaN, minute: rest.length > 0 ? NUMBERS.get(rest.join(' ')) ?? NaN : 0, day24: false }
}

/** The time that CLOCK found, from its three groups. null when it is none. */
export function readClock(time: string, unit: string, part: string): Clock | null {
  const bad = { min: 0, open: false, bad: true }
  if (/midnight/i.test(time)) return part ? bad : { min: 0, open: false }
  if (/noon|midday/i.test(time)) return part ? bad : { min: HALF_DAY, open: false }
  const t = said(time)
  if (!t || !(t.hour < 24) || !(t.minute < HOUR_MINUTES)) return null
  const half = /[ap](?=\.?\s?m)/i.exec(unit.replace(/o'?\s?clock/i, ''))?.[0]!.toLowerCase()
  const open = !t.day24 && t.hour >= 1 && t.hour < 13
  const min = (open && t.hour === 12 ? 0 : t.hour) * HOUR_MINUTES + t.minute
  if (t.bad) return bad
  if (half && !open) return bad
  const exact = half === 'p' ? min + HALF_DAY : min
  if (!part) return { min: exact, open: open && !half }
  const name = partOf(part)!
  // "2 AM at night" says its half of the day. "3 PM in the morning" does not fit.
  if (half === 'a' && name === 'night' && exact < 5 * HOUR_MINUTES) return { min: exact, open: false }
  const inPart = PARTS[name](exact, open && !half)
  return inPart === null ? bad : { min: inPart, open: false }
}

export type PartName = 'morning' | 'afternoon' | 'evening' | 'night'
export const partOf = (text: string): PartName | null => (/morning|afternoon|evening|night/i.exec(text)?.[0].toLowerCase() as PartName) ?? null

const inside = (min: number, from: number, to: number) => (min >= from * HOUR_MINUTES && min < to * HOUR_MINUTES ? min : null)
/**
 * A time together with a part of its own day. null when they do not fit, or when it is not clear which day it is: "on
 * Saturday at one at night" can be either end of that night.
 */
const PARTS: Record<PartName, (min: number, open: boolean) => number | null> = {
  // "Twelve in the morning" is midnight for one and noon for the other.
  morning: (min) => inside(min, 1, 12),
  afternoon: (min, open) => inside(open ? min + HALF_DAY : min, 12, 19),
  evening: (min, open) => inside(open ? min + HALF_DAY : min, 16, 24),
  night: (min, open) => inside(open ? min + HALF_DAY : min, 17, 24),
}

/**
 * A time in a part of a day that was said for itself ("Friday night at one", "tonight at twelve"), in minutes of that day.
 * More than a day: the hours after midnight belong to the night, and to the evening the midnight that ends it.
 */
export function timeInPart({ min, open }: Clock, part: PartName): number | null {
  const small = open || min < HALF_DAY ? min : null
  // "Tonight at 4:30" is before the evening for one and before the morning for another.
  if (part === 'night' && min >= (open ? 4 : 16) * HOUR_MINUTES && min < (open ? 5 : 17) * HOUR_MINUTES) return open ? null : min
  if (small !== null && part === 'night' && small < 5 * HOUR_MINUTES) return small + DAY_MINUTES
  if (small !== null && part === 'evening' && small < HOUR_MINUTES) return small + DAY_MINUTES
  return PARTS[part](min, open)
}
