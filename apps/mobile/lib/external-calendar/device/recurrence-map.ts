/**
 * Repeat rules between the form's RRULE strings and EventKit's recurrence rule
 * (R5.5). Parsing and building reuse lib/event-repeat; only the three shapes
 * the form can produce (presets, interval, weekdays, count, end date) cross.
 */
import type { RecurrenceRule } from 'expo-calendar'
import { REPEAT_FREQS, WEEKDAY_CODES, buildCustomRule, parseRepeat, type CustomRepeat, type RepeatFreq } from '../../event-repeat'

export type RuleToNative = { ok: true; rule: RecurrenceRule | null } | { ok: false; reason: string }

type Frequency = RecurrenceRule['frequency']
const FREQUENCY: Record<RepeatFreq, string> = { DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'monthly', YEARLY: 'yearly' }
const FREQ_OF = Object.fromEntries(Object.entries(FREQUENCY).map(([k, v]) => [v, k])) as Record<string, RepeatFreq>

/** EventKit numbers the weekdays from Sunday = 1. */
const dayNumber = (code: (typeof WEEKDAY_CODES)[number]) => WEEKDAY_CODES.indexOf(code) + 1

export function ruleToNative(rule: string | null | undefined): RuleToNative {
  const parsed = parseRepeat(rule)
  if (parsed.kind === 'none') return { ok: true, rule: null }
  if (parsed.kind === 'other') {
    return { ok: false, reason: 'This repeat cannot be saved to a device calendar. Choose Daily, Weekly, Monthly, Yearly or a custom repeat.' }
  }
  if (parsed.kind === 'preset') return { ok: true, rule: { frequency: FREQUENCY[parsed.freq] as Frequency } }
  const c = parsed.custom
  const native: RecurrenceRule = { frequency: FREQUENCY[c.freq] as Frequency }
  if (c.interval > 1) native.interval = c.interval
  if (c.freq === 'WEEKLY' && c.byDay.length > 0) {
    native.daysOfTheWeek = c.byDay.map((code) => ({ dayOfTheWeek: dayNumber(code) as never }))
  }
  if (c.end.kind === 'count') native.occurrence = c.end.count
  if (c.end.kind === 'until') {
    const [y, m, d] = c.end.date.split('-').map(Number)
    native.endDate = new Date(y, m - 1, d, 23, 59, 59).toISOString()
  }
  return { ok: true, rule: native }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** The form's rule for an EventKit recurrence, or null when there is none or it is not one the form knows. */
export function nativeToRule(rule: RecurrenceRule | null | undefined): string | null {
  if (!rule) return null
  const freq = FREQ_OF[String(rule.frequency)]
  if (!freq || !REPEAT_FREQS.includes(freq)) return null
  const custom: CustomRepeat = {
    freq,
    interval: Math.max(1, Math.min(99, rule.interval ?? 1)),
    byDay:
      freq === 'WEEKLY'
        ? (rule.daysOfTheWeek ?? [])
            .map((d) => WEEKDAY_CODES[Number(d.dayOfTheWeek) - 1])
            .filter((c): c is (typeof WEEKDAY_CODES)[number] => !!c)
        : [],
    end: { kind: 'never' },
  }
  if (rule.occurrence && rule.occurrence > 0) custom.end = { kind: 'count', count: rule.occurrence }
  else if (rule.endDate) {
    const d = new Date(rule.endDate)
    if (!Number.isNaN(d.getTime())) custom.end = { kind: 'until', date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }
  }
  return buildCustomRule(custom)
}

/**
 * How the form treats the repeat of an existing device event. A rule the
 * form can express is editable. A rule with parts the form cannot show (the
 * second Tuesday of the month, a yearly rule by month, several weekdays on a
 * monthly rule and so on) is locked: the form shows it as text and it is
 * never written back, so editing the title cannot rewrite it.
 */
export interface NativeRepeat {
  /** The form's RRULE for an editable rule, else null. */
  rule: string | null
  locked: boolean
  /** A short human description of a locked rule, for example "Repeats monthly on the 2nd Tuesday". */
  description: string | null
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const UNITS: Record<string, [string, string]> = {
  daily: ['day', 'days'],
  weekly: ['week', 'weeks'],
  monthly: ['month', 'months'],
  yearly: ['year', 'years'],
}

const filled = (list: readonly unknown[] | undefined): boolean => Array.isArray(list) && list.length > 0

function ordinal(n: number): string {
  if (n === -1) return 'last'
  const abs = Math.abs(n)
  const suffix = abs % 100 >= 11 && abs % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][abs % 10] ?? 'th'
  return n < 0 ? `${abs}${suffix} to last` : `${abs}${suffix}`
}

function describeLocked(rule: RecurrenceRule): string {
  const unit = UNITS[String(rule.frequency)]
  const interval = rule.interval ?? 1
  let text = unit ? (interval > 1 ? `Repeats every ${interval} ${unit[1]}` : `Repeats ${String(rule.frequency)}`) : 'Repeats'
  const parts: string[] = []
  const days = (rule.daysOfTheWeek ?? []).map((d) => {
    const name = WEEKDAY_NAMES[Number(d.dayOfTheWeek) - 1]
    if (!name) return null
    return d.weekNumber ? `the ${ordinal(d.weekNumber)} ${name}` : name
  })
  const dayNames = days.filter((d): d is string => !!d)
  if (dayNames.length > 0) parts.push(`on ${dayNames.join(', ')}`)
  if (filled(rule.daysOfTheMonth)) parts.push(`on day ${rule.daysOfTheMonth!.join(', ')} of the month`)
  if (filled(rule.monthsOfTheYear)) {
    parts.push(`in ${rule.monthsOfTheYear!.map((m) => MONTH_NAMES[Number(m) - 1] ?? String(m)).join(', ')}`)
  }
  if (parts.length > 0) text += ` ${parts.join(' ')}`
  return text
}

export function readNativeRepeat(rule: RecurrenceRule | null | undefined): NativeRepeat {
  if (!rule) return { rule: null, locked: false, description: null }
  const freq = FREQ_OF[String(rule.frequency)]
  const weekdaysFit =
    !filled(rule.daysOfTheWeek) || (freq === 'WEEKLY' && rule.daysOfTheWeek!.every((d) => !d.weekNumber))
  const unrepresentable =
    !freq ||
    !weekdaysFit ||
    filled(rule.daysOfTheMonth) ||
    filled(rule.monthsOfTheYear) ||
    filled(rule.weeksOfTheYear) ||
    filled(rule.daysOfTheYear) ||
    filled(rule.setPositions) ||
    (rule.interval ?? 1) > 99 ||
    (rule.interval ?? 1) < 1 ||
    (!!rule.occurrence && rule.occurrence > 0 && !!rule.endDate)
  if (unrepresentable) return { rule: null, locked: true, description: describeLocked(rule) }
  return { rule: nativeToRule(rule), locked: false, description: null }
}
