/**
 * The one place that lets rrule search for dates, with the same limits for every rule.
 *
 * A rule is checked first (assertUsableRule): its values must be in range and it must be able to match. Then it is
 * followed to the end of the window that is asked for, for MAX_RULE_STEPS steps at most. A rule that is refused throws;
 * the callers then show the event once, or leave the repeat out.
 *
 * A rule begins when its event or task does, which the caller gives as a wall clock. A start or a time zone that the rule
 * has of its own is not used.
 */
import { RRule, type Options } from 'rrule'

export type RuleOptions = Partial<Options>

/** The longest rule that is read. */
export const MAX_RULE_CHARS = 1200
/** The most steps (hours, days, weeks, months or years, times INTERVAL) a rule may take to the end of the window. */
export const MAX_RULE_STEPS = 50_000
/** When there is no clock to stop it: the most steps, and the most days times values (BYDAY=MO,TU has two) looked at. */
const MAX_STEPS_UNTIMED = 20_000
const MAX_WORK = 500_000
const MAX_INTERVAL = 1_000_000
/** The most times of day in one rule: every five minutes. */
const MAX_TIMES = 288
/** The most dates given for one rule and window. */
const MAX_DATES = 10_000
/** Whether a rule has any date at all is looked up this far from its start. */
const SEARCH_YEARS = 12
const SEARCH_STEPS = 5000

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
/** By frequency, YEARLY to HOURLY: the days one step looks at, and the least time it moves on. */
const STEP_DAYS = [366, 31, 7, 1, 1]
const STEP_MS = [365 * DAY_MS, 28 * DAY_MS, 7 * DAY_MS, DAY_MS, HOUR_MS]
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

/** Lowest and highest value of each list, and whether it may count from the end. */
const RANGES = {
  bymonth: [1, 12, false],
  bymonthday: [1, 31, true],
  byyearday: [1, 366, true],
  byweekno: [1, 53, true],
  bysetpos: [1, 366, true],
  byhour: [0, 23, false],
  byminute: [0, 59, false],
  bysecond: [0, 60, false],
} as const

const LISTS = [...(Object.keys(RANGES) as (keyof typeof RANGES)[]), 'byweekday'] as const

const list = <T>(v: T | T[] | null | undefined): T[] => (v === null || v === undefined ? [] : Array.isArray(v) ? v : [v])
export const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))
const isCount = (v: unknown) => v === null || v === undefined || (Number.isSafeInteger(v) && (v as number) >= 1)
/** How many times of day one step has. */
const timesOf = (r: RuleOptions) => [r.freq === RRule.HOURLY ? null : r.byhour, r.byminute, r.bysecond].reduce<number>((n, v) => n * (list(v).length || 1), 1)

/**
 * Throws when the rule has a value out of range, repeats more often than hourly or can never match: a 30th of February,
 * the fifth of one time a day, or, with `start`, every 24 hours at an hour that is never reached.
 */
export function assertUsableRule(rule: RuleOptions, start?: Date): void {
  const { freq } = rule
  if (typeof freq !== 'number' || !(freq >= RRule.YEARLY && freq <= RRule.SECONDLY)) throw new Error('no frequency')
  if (freq > RRule.HOURLY) throw new Error('more often than hourly')
  if (!isCount(rule.interval) || (rule.interval ?? 1) > MAX_INTERVAL) throw new Error('INTERVAL out of range')
  if (!isCount(rule.count)) throw new Error('COUNT out of range')
  if (rule.byeaster !== null && rule.byeaster !== undefined) throw new Error('BYEASTER is not in the standard')
  for (const [name, [min, max, fromEnd]] of Object.entries(RANGES)) {
    const ok = list(rule[name as keyof typeof RANGES]).every((v) => Number.isInteger(v) && ((v >= min && v <= max) || (fromEnd && v <= -min && v >= -max)))
    if (!ok) throw new Error(`${name.toUpperCase()} out of range`)
  }
  for (const day of list(rule.byweekday)) {
    const n = typeof day === 'object' && day ? day.n : 1
    if (day === undefined || day === null || (n !== undefined && !(Math.abs(n) >= 1 && Math.abs(n) <= 53))) throw new Error('BYDAY out of range')
  }
  const months = list(rule.bymonth)
  const days = list(rule.bymonthday)
  // A 29th of February exists in leap years.
  if (months.length > 0 && days.length > 0 && !months.some((m) => days.some((d) => Math.abs(d) <= DAYS_IN_MONTH[m - 1]))) {
    throw new Error('no such day in those months')
  }
  const times = timesOf(rule)
  if (times > MAX_TIMES) throw new Error('too many times a day')
  const places = list(rule.bysetpos)
  if (places.length > 0 && places.every((p) => Math.abs(p) > times * STEP_DAYS[freq])) throw new Error('BYSETPOS out of range')
  const hours = list(rule.byhour)
  if (freq === RRule.HOURLY && start && hours.length > 0) {
    // From its start the rule only ever comes to hours that are a multiple of this apart.
    const apart = gcd(rule.interval ?? 1, 24)
    if (!hours.some((h) => (h - start.getUTCHours()) % apart === 0)) throw new Error('BYHOUR is never reached')
  }
}

/**
 * A rule's text, with or without "RRULE:", and without a start or time zone that it has of its own. Throws when it cannot
 * be read or used (assertUsableRule).
 */
export function readRule(text: string, start?: Date): RuleOptions {
  if (text.length > MAX_RULE_CHARS) throw new Error('rule too long')
  const rule: RuleOptions = { ...RRule.parseString(text), dtstart: null, tzid: null }
  assertUsableRule(rule, start)
  return rule
}

/** A rule in words ("every week on Monday"). Throws like readRule. */
export function ruleInWords(text: string): string {
  return new RRule(readRule(text)).toText()
}

export interface RuleDatesOptions {
  /** The most dates to give (default MAX_DATES). */
  limit?: number
  /** Asked now and then; when it says so the rule is given up. Without it the work is limited by number. */
  outOfTime?: () => boolean
}

const WINDOW_DONE = new Error('the window is done')

function search(rule: RuleOptions, start: Date, from: Date, to: Date, maxSteps: number, { limit = MAX_DATES, outOfTime }: RuleDatesOptions): Date[] {
  const series = new RRule({ ...rule, dtstart: start, tzid: null }, true)
  const freq = rule.freq!
  const interval = rule.interval ?? 1
  const values = LISTS.reduce((n, name) => n + list<unknown>(rule[name]).length, 0)
  const work = STEP_DAYS[freq] * Math.max(1, values, timesOf(rule))
  const most = outOfTime ? maxSteps : Math.min(maxSteps, MAX_STEPS_UNTIMED, Math.max(10, Math.ceil(MAX_WORK / work)))
  // A week more: the first step of a weekly rule goes to the start of the week, which can be nearer.
  const stepsTo = (at: Date) => Math.max(0, Math.ceil((at.getTime() - start.getTime() + 7 * DAY_MS) / (interval * STEP_MS[freq]))) + 2
  const tooFar = stepsTo(from) > most
  if (tooFar && !outOfTime) throw new Error('the window is too far from the start')
  const needed = stepsTo(to)
  const askEvery = Math.min(500, Math.max(1, Math.floor(20_000 / work)))

  // rrule reads `interval` once at the beginning and twice in every step, so the steps are counted here.
  let reads = 0
  Object.defineProperty(series.options, 'interval', {
    get() {
      const step = reads++ / 2
      if (step > needed) throw WINDOW_DONE
      if (step > most) throw tooFar ? new Error('too many steps') : WINDOW_DONE
      if (outOfTime && step > 0 && step % askEvery === 0 && outOfTime()) throw new Error('out of time')
      return interval
    },
  })
  const found: Date[] = []
  try {
    series.between(from, to, true, (date) => found.push(date) < limit)
  } catch (e) {
    if (e !== WINDOW_DONE) throw e
  }
  return found
}

/**
 * The dates of a rule from `from` to `to` (both included), for a series that begins at `start`. Throws when the rule
 * cannot be used, begins too far before the window to be followed there, or has no date at all although the window holds
 * its start; one that only ended (UNTIL) before its first date has none, and does not throw.
 */
export function ruleDates(rule: string | RuleOptions, start: Date, from: Date, to: Date, options: RuleDatesOptions = {}): Date[] {
  const usable = typeof rule === 'string' ? readRule(rule) : rule
  assertUsableRule(usable, start)
  const found = search(usable, start, from, to, MAX_RULE_STEPS, options)
  if (found.length === 0 && start >= from && start <= to) {
    const later = new Date(start.getTime() + SEARCH_YEARS * 366 * DAY_MS)
    const ever = search({ ...usable, until: null, count: null }, start, start, later, SEARCH_STEPS, { ...options, limit: 1 })
    if (ever.length === 0) throw new Error('the rule never matches')
  }
  return found
}
