/**
 * The custom repeat of the event form: "every N days / weeks / months / years",
 * weekdays for weekly, and an end (never, on a date, after N times).
 *
 * This only builds and reads the RRULE string stored in events.recurrence_rule.
 * Expansion stays in lib/recurrence.ts (shared expandRecurringEvents), so a
 * custom rule behaves exactly like the presets: the series runs on floating
 * wall-clock time, a monthly rule on the 31st skips months without a 31st, and
 * a yearly rule on Feb 29 only fires in leap years (RFC 5545).
 *
 * parseRepeat() is strict on purpose. A rule it cannot show losslessly (BYSETPOS,
 * BYMONTHDAY, ordinal weekdays, ...) comes back as 'other' and the form keeps
 * the stored string untouched instead of rewriting it.
 */
import { buildRRule } from '@skylite/shared'

export type RepeatFreq = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'

/** RFC 5545 weekday codes in Sunday-first order (Date#getUTCDay order). */
export const WEEKDAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const
export type WeekdayCode = (typeof WEEKDAY_CODES)[number]

export const WEEKDAY_NAMES: Record<WeekdayCode, { short: string; long: string }> = {
  SU: { short: 'Sun', long: 'Sunday' },
  MO: { short: 'Mon', long: 'Monday' },
  TU: { short: 'Tue', long: 'Tuesday' },
  WE: { short: 'Wed', long: 'Wednesday' },
  TH: { short: 'Thu', long: 'Thursday' },
  FR: { short: 'Fri', long: 'Friday' },
  SA: { short: 'Sat', long: 'Saturday' },
}

export const REPEAT_FREQS: readonly RepeatFreq[] = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']
export const MIN_INTERVAL = 1
export const MAX_INTERVAL = 99
export const MIN_COUNT = 1
export const MAX_COUNT = 999

export type RepeatEnd =
  | { kind: 'never' }
  /** Last day a repeat may fall on, 'YYYY-MM-DD' (inclusive). */
  | { kind: 'until'; date: string }
  | { kind: 'count'; count: number }

export interface CustomRepeat {
  freq: RepeatFreq
  /** 1 to 99. */
  interval: number
  /** Weekly only. Empty means "the weekday of the start date". */
  byDay: WeekdayCode[]
  end: RepeatEnd
}

export const DEFAULT_CUSTOM_REPEAT: CustomRepeat = {
  freq: 'WEEKLY',
  interval: 1,
  byDay: [],
  end: { kind: 'never' },
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/

const clampInt = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.trunc(n)))

/** Weekday code of a 'YYYY-MM-DD' key (a calendar date, no time zone involved). */
export function weekdayOf(dateKey: string): WeekdayCode {
  return WEEKDAY_CODES[new Date(`${dateKey}T00:00:00Z`).getUTCDay()]
}

/** `codes` once each, in Sunday-first order. */
function sortedUnique(codes: readonly WeekdayCode[]): WeekdayCode[] {
  return WEEKDAY_CODES.filter((c) => codes.includes(c))
}

/**
 * The RRULE line for a custom repeat. Out-of-range numbers are clamped, so the
 * result is always a rule parseRepeat() reads back. `startWeekday` (weekly)
 * lets a set holding only the start date's weekday collapse to no BYDAY, which
 * rrule reads as the same rule.
 */
export function buildCustomRule(custom: CustomRepeat, startWeekday?: WeekdayCode): string {
  const interval = clampInt(custom.interval, MIN_INTERVAL, MAX_INTERVAL)
  const end = custom.end
  const untilDate = end.kind === 'until' && DATE_KEY.test(end.date) ? new Date(`${end.date}T00:00:00Z`) : undefined
  const base = buildRRule({
    frequency: custom.freq,
    interval,
    count: end.kind === 'count' ? clampInt(end.count, MIN_COUNT, MAX_COUNT) : undefined,
    until: untilDate && !Number.isNaN(untilDate.getTime()) ? untilDate : undefined,
  })
  const days = custom.freq === 'WEEKLY' ? sortedUnique(custom.byDay) : []
  const onlyStartDay = days.length === 1 && startWeekday !== undefined && days[0] === startWeekday
  if (days.length === 0 || onlyStartDay) return base
  // BYDAY goes after FREQ / INTERVAL and before COUNT / UNTIL.
  const parts = base.replace(/^RRULE:/, '').split(';')
  const at = parts.findIndex((p) => /^(COUNT|UNTIL)=/.test(p))
  parts.splice(at < 0 ? parts.length : at, 0, `BYDAY=${days.join(',')}`)
  return `RRULE:${parts.join(';')}`
}

export type ParsedRepeat =
  | { kind: 'none' }
  /** The plain Daily / Weekly / Monthly / Yearly presets. */
  | { kind: 'preset'; freq: RepeatFreq }
  | { kind: 'custom'; custom: CustomRepeat }
  /** A rule the form cannot edit; keep the stored string as it is. */
  | { kind: 'other'; rule: string }

/** Read a stored rule the way the form shows it. */
export function parseRepeat(rule: string | null | undefined): ParsedRepeat {
  if (!rule || !rule.trim()) return { kind: 'none' }
  const other: ParsedRepeat = { kind: 'other', rule }
  const parts = rule
    .trim()
    .replace(/^RRULE:/i, '')
    .split(';')
    .filter(Boolean)
  const map = new Map<string, string>()
  for (const part of parts) {
    const eq = part.indexOf('=')
    if (eq <= 0) return other
    const key = part.slice(0, eq).toUpperCase()
    if (map.has(key)) return other
    map.set(key, part.slice(eq + 1).toUpperCase())
  }

  const freq = map.get('FREQ') as RepeatFreq | undefined
  if (!freq || !REPEAT_FREQS.includes(freq)) return other

  let interval = 1
  const rawInterval = map.get('INTERVAL')
  if (rawInterval !== undefined) {
    if (!/^\d{1,2}$/.test(rawInterval)) return other
    interval = Number(rawInterval)
    if (interval < MIN_INTERVAL || interval > MAX_INTERVAL) return other
  }

  let byDay: WeekdayCode[] = []
  const rawDays = map.get('BYDAY')
  if (rawDays !== undefined) {
    if (freq !== 'WEEKLY') return other
    const codes = rawDays.split(',')
    if (!codes.every((c): c is WeekdayCode => (WEEKDAY_CODES as readonly string[]).includes(c))) return other
    byDay = sortedUnique(codes as WeekdayCode[])
    if (byDay.length !== codes.length) return other
  }

  const rawCount = map.get('COUNT')
  const rawUntil = map.get('UNTIL')
  if (rawCount !== undefined && rawUntil !== undefined) return other
  let end: RepeatEnd = { kind: 'never' }
  if (rawCount !== undefined) {
    if (!/^\d{1,3}$/.test(rawCount)) return other
    const count = Number(rawCount)
    if (count < MIN_COUNT || count > MAX_COUNT) return other
    end = { kind: 'count', count }
  } else if (rawUntil !== undefined) {
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z?)?$/.exec(rawUntil)
    if (!m) return other
    const date = `${m[1]}-${m[2]}-${m[3]}`
    if (Number.isNaN(new Date(`${date}T00:00:00Z`).getTime())) return other
    end = { kind: 'until', date }
  }

  for (const key of map.keys()) {
    if (!['FREQ', 'INTERVAL', 'BYDAY', 'COUNT', 'UNTIL'].includes(key)) return other
  }

  const plain = interval === 1 && byDay.length === 0 && end.kind === 'never'
  if (plain) return { kind: 'preset', freq }
  return { kind: 'custom', custom: { freq, interval, byDay, end } }
}

const UNIT: Record<RepeatFreq, [string, string]> = {
  DAILY: ['day', 'days'],
  WEEKLY: ['week', 'weeks'],
  MONTHLY: ['month', 'months'],
  YEARLY: ['year', 'years'],
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** 'YYYY-MM-DD' as 'Jun 5, 2026' (date only, no time zone). */
export function formatRepeatDate(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number)
  return `${MONTHS[m - 1]} ${d}, ${y}`
}

/** A short sentence for the Repeat row and its VoiceOver label. */
export function describeCustomRepeat(custom: CustomRepeat): string {
  const [one, many] = UNIT[custom.freq]
  let text = custom.interval === 1 ? `Every ${one}` : `Every ${custom.interval} ${many}`
  if (custom.freq === 'WEEKLY' && custom.byDay.length > 0) {
    text += ` on ${sortedUnique(custom.byDay).map((c) => WEEKDAY_NAMES[c].short).join(', ')}`
  }
  if (custom.end.kind === 'count') {
    text += custom.end.count === 1 ? ', 1 time' : `, ${custom.end.count} times`
  } else if (custom.end.kind === 'until') {
    text += `, until ${formatRepeatDate(custom.end.date)}`
  }
  return text
}

/**
 * A reason the repeat cannot be saved with this start date, or null. The first
 * occurrence of a weekly rule must be the event itself, so the start date has
 * to fall on one of the chosen weekdays.
 */
export function repeatProblem(custom: CustomRepeat, startDate: string): string | null {
  if (custom.freq === 'WEEKLY' && custom.byDay.length > 0 && !custom.byDay.includes(weekdayOf(startDate))) {
    return `The start date is a ${WEEKDAY_NAMES[weekdayOf(startDate)].long}. Pick that weekday too, or move the start date.`
  }
  if (custom.end.kind === 'until') {
    if (!DATE_KEY.test(custom.end.date)) return 'Pick the date the repeat ends.'
    if (custom.end.date < startDate) return 'The repeat cannot end before the event starts.'
  }
  return null
}

/** A note for rules that skip some periods (31st of a month, Feb 29), or null. */
export function repeatNote(custom: CustomRepeat, startDate: string): string | null {
  if (!DATE_KEY.test(startDate)) return null
  const [, m, d] = startDate.split('-').map(Number)
  if (custom.freq === 'MONTHLY' && d > 28) return `Months without a day ${d} are skipped.`
  if (custom.freq === 'YEARLY' && m === 2 && d === 29) return 'Only leap years have February 29, so other years are skipped.'
  return null
}
