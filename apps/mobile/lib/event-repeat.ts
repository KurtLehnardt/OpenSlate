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
import { buildRRule, describeRecurrence } from '@skylite/shared'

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
 * result is always a rule parseRepeat() reads back.
 *
 * BYDAY is written whenever weekdays are chosen, even a single one: the
 * weekday the form shows as the start date can differ from the series' own
 * start (editing "all events" from a later occurrence), so it must never be
 * dropped as redundant. With any weekday chosen and an interval above 1, WKST=SU
 * is written too: the app's weeks start on Sunday, rrule's default is Monday,
 * and the two disagree about which days share a week.
 */
export function buildCustomRule(custom: CustomRepeat): string {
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
  if (days.length === 0) return base
  // BYDAY (and WKST) go after FREQ / INTERVAL and before COUNT / UNTIL.
  const parts = base.replace(/^RRULE:/, '').split(';')
  const at = parts.findIndex((p) => /^(COUNT|UNTIL)=/.test(p))
  const added = [`BYDAY=${days.join(',')}`, ...(interval > 1 ? ['WKST=SU'] : [])]
  parts.splice(at < 0 ? parts.length : at, 0, ...added)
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

  const wkst = map.get('WKST')
  if (wkst !== undefined && wkst !== 'SU') return other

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
    if (!['FREQ', 'INTERVAL', 'BYDAY', 'WKST', 'COUNT', 'UNTIL'].includes(key)) return other
  }

  const plain = interval === 1 && byDay.length === 0 && end.kind === 'never' && wkst === undefined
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

/** "Every week on Tue", for any stored rule. */
export function describeRule(rule: string): string {
  const parsed = parseRepeat(rule)
  if (parsed.kind === 'preset') return describeCustomRepeat({ ...DEFAULT_CUSTOM_REPEAT, freq: parsed.freq })
  if (parsed.kind === 'custom') return describeCustomRepeat(parsed.custom)
  const text = describeRecurrence(rule)
  return text.charAt(0).toUpperCase() + text.slice(1)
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

/**
 * A stable key for a stored rule: upper case, no RRULE: prefix, parts sorted,
 * and the defaults INTERVAL=1 left out. Two rules with the same key expand to
 * the same occurrences. A date-only UNTIL and one with a time keep different
 * keys on purpose (date-only ends at midnight, so the last day's occurrence is
 * left out), and nothing here rewrites either.
 */
function ruleKey(rule: string): string {
  return rule
    .trim()
    .replace(/^RRULE:/i, '')
    .split(';')
    .map((p) => p.trim().toUpperCase())
    .filter((p) => p && p !== 'INTERVAL=1')
    .map((p) => (p.startsWith('BYDAY=') ? `BYDAY=${p.slice(6).split(',').sort().join(',')}` : p))
    .sort()
    .join(';')
}

/** True when two stored rules (either may be empty) mean the same thing. */
export function sameRule(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = a?.trim() || null
  const y = b?.trim() || null
  if (x === null || y === null) return x === y
  return ruleKey(x) === ruleKey(y)
}

/** The custom repeat to start from when "Custom" is picked while `rule` is selected. */
export function customFromRule(rule: string | null | undefined): CustomRepeat {
  const parsed = parseRepeat(rule)
  if (parsed.kind === 'preset') return { ...DEFAULT_CUSTOM_REPEAT, freq: parsed.freq, byDay: [] }
  if (parsed.kind === 'custom') return parsed.custom
  return DEFAULT_CUSTOM_REPEAT
}

/**
 * What the form saves for Repeat. `rule` is the rule the form's picks build
 * (the plain rule string, or the custom repeat); when it means the same as
 * the stored rule, the stored text is kept, so a series with exceptions is
 * not treated as changed (and its exceptions wiped) by a rewrite. `problem`
 * is a message when the picks cannot be saved with this start date.
 */
export function resolveRepeatRule(args: {
  rule: string | null
  custom: CustomRepeat | null
  startDate: string
  stored: string | null | undefined
}): { rule: string | null; problem: string | null } {
  if (args.custom) {
    const problem = repeatProblem(args.custom, args.startDate)
    if (problem) return { rule: null, problem }
  }
  const built = args.custom ? buildCustomRule(args.custom) : args.rule
  if (!args.stored) return { rule: built, problem: null }
  // Compare what the rules say, not their spelling: a stored rule without
  // WKST, or with a date-only UNTIL, is the same custom repeat as the one the
  // editor shows, and is saved as it was.
  const storedParsed = parseRepeat(args.stored)
  const same =
    args.custom && storedParsed.kind === 'custom'
      ? JSON.stringify(args.custom) === JSON.stringify(storedParsed.custom)
      : sameRule(built, args.stored)
  return { rule: same ? args.stored : built, problem: null }
}
