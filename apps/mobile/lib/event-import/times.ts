/**
 * Reading times of day out of a line of text, 12 and 24 hour. Pure.
 *
 * This only READS times. Showing a time to a person goes through lib/dates.ts
 * and the app's time format setting; that is why this file is listed in the
 * time-format guard's exceptions for reading am/pm.
 *
 * A time that cannot be read with confidence is reported as `ambiguous`, never
 * guessed: `6:30` with no am/pm could be morning or evening.
 */

export interface TimeSpan {
  index: number
  length: number
}

export type TimeReading =
  | { status: 'none' }
  | { status: 'ambiguous' | 'deadline' | 'invalid' | 'several'; spans: TimeSpan[] }
  | { status: 'ok'; start: string; end: string | null; spans: TimeSpan[] }

interface Token {
  index: number
  length: number
  raw: string
  word: 'noon' | 'midnight' | null
  hr: number
  minutes: number | null
  colon: boolean
  leadingZero: boolean
  meridiem: 'a' | 'p' | null
}

const TOKEN = /(^|[^\w:./$])(noon|midnight|(\d{1,2})(?::(\d{2}))?(?:\s*([ap])\.?m\.?)?)(?!\w)/gi
const CONNECTOR = /^\s*(?:-|to|until|till)\s*$/i
const DEADLINE_BEFORE = /\b(?:by|before|until|till|no later than)\s*$/i

const pad2 = (n: number) => String(n).padStart(2, '0')
const hhmm = (minutes: number) => `${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`

function tokens(text: string): Token[] {
  const out: Token[] = []
  for (const m of text.matchAll(TOKEN)) {
    const index = m.index! + m[1].length
    const raw = m[2]
    const word = /^noon$/i.test(raw) ? 'noon' : /^midnight$/i.test(raw) ? 'midnight' : null
    out.push({
      index,
      length: raw.length,
      raw,
      word,
      hr: m[3] !== undefined ? Number(m[3]) : 0,
      minutes: m[4] !== undefined ? Number(m[4]) : null,
      colon: m[4] !== undefined,
      leadingZero: m[3] !== undefined && m[3].length === 2 && m[3].startsWith('0'),
      meridiem: m[5] ? (m[5].toLowerCase() as 'a' | 'p') : null,
    })
  }
  return out
}

const isTime = (t: Token) => t.word !== null || t.colon || t.meridiem !== null

/** Minutes since midnight for a token with a meridiem or a word; null when out of range. */
function withMeridiem(t: Token, meridiem: 'a' | 'p'): number | null {
  const min = t.minutes ?? 0
  if (t.hr < 1 || t.hr > 12 || min > 59) return null
  const base = t.hr % 12
  return (meridiem === 'p' ? base + 12 : base) * 60 + min
}

/** A token read on its own: noon, 4:30 PM, 16:30. 'ambiguous' when a colon time has no am/pm and could be either. */
function single(t: Token): number | 'ambiguous' | null {
  if (t.word === 'noon') return 12 * 60
  if (t.word === 'midnight') return 0
  if (t.meridiem) return withMeridiem(t, t.meridiem)
  if (!t.colon) return null
  const min = t.minutes ?? 0
  if (t.hr > 23 || min > 59) return null
  if (t.hr >= 13 || t.hr === 0 || t.leadingZero) return t.hr * 60 + min
  return 'ambiguous'
}

/** Reads the one time or time range in `text`. Spans are where it was, so the caller can blank them. */
export function readTimes(text: string): TimeReading {
  const toks = tokens(text)
  const spans: TimeSpan[] = []
  const values: { start: number; end: number | null }[] = []
  let ambiguous = false
  let deadline = false
  let invalid = false

  for (let i = 0; i < toks.length; i++) {
    const a = toks[i]
    const b = toks[i + 1]
    const between = b ? text.slice(a.index + a.length, b.index) : ''
    // A range: "4:30-5:30 PM", "4-5pm", "9am-noon", "3:00 to 7:00 PM".
    if (b && CONNECTOR.test(between) && (b.word !== null || b.meridiem !== null || (a.colon && b.colon))) {
      const end = single(b)
      let start: number | 'ambiguous' | null = null
      if (end === 'ambiguous') start = null
      else if (end !== null) {
        if (a.word !== null || a.meridiem !== null) start = single(a)
        else if (b.meridiem) {
          // The first time borrows the other's am/pm, unless that would start after the end.
          const same = withMeridiem(a, b.meridiem)
          const other = withMeridiem(a, b.meridiem === 'p' ? 'a' : 'p')
          start = same !== null && same <= end ? same : other
        } else if (end >= 13 * 60 || b.leadingZero) start = single({ ...a, leadingZero: true })
        else start = 'ambiguous'
      }
      const range = { index: a.index, length: b.index + b.length - a.index }
      if (end === 'ambiguous' || start === 'ambiguous') ambiguous = true
      else if (start === null || end === null) invalid = true
      else {
        spans.push(range)
        values.push({ start, end: end > start ? end : null })
      }
      if (end === 'ambiguous' || start === 'ambiguous' || start === null || end === null) spans.push(range)
      i++
      continue
    }
    if (!isTime(a)) continue
    const before = text.slice(0, a.index)
    if (DEADLINE_BEFORE.test(before)) {
      deadline = true
      spans.push({ index: a.index, length: a.length })
      continue
    }
    const v = single(a)
    spans.push({ index: a.index, length: a.length })
    if (v === 'ambiguous') ambiguous = true
    else if (v === null) invalid = true
    else values.push({ start: v, end: null })
  }

  if (spans.length === 0) return { status: 'none' }
  if (deadline) return { status: 'deadline', spans }
  if (invalid) return { status: 'invalid', spans }
  if (ambiguous) return { status: 'ambiguous', spans }
  if (values.length > 1) return { status: 'several', spans }
  const v = values[0]
  return { status: 'ok', start: hhmm(v.start), end: v.end === null ? null : hhmm(v.end), spans }
}
