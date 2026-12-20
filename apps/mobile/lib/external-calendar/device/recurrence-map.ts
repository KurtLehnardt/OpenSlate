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
