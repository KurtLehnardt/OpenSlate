/**
 * The limits for repeat rules: which values a rule may have, and how many steps, dates and days are looked at. Every way in
 * which the app reads a rule is tried here with a generated set of rules, in a child process with a time limit.
 */
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { RRule } from 'rrule'
import { describe, expect, it } from 'vitest'
import { perfBudget } from './testing/perf-budget'
import type { RuleResult } from './testing/rule-child'

const MOBILE = join(dirname(fileURLToPath(import.meta.url)), '..')
const LIMIT_MS = perfBudget(60_000)

/** What the app reads from each rule and start in January 2027. Throws with the rule that went over the time limit. */
function inChild(rules: [string, string][]): RuleResult[] {
  const child = spawnSync(process.execPath, ['lib/testing/run-ts.cjs', 'lib/testing/rule-child.ts'], {
    cwd: MOBILE,
    input: JSON.stringify(rules),
    timeout: LIMIT_MS,
    killSignal: 'SIGKILL',
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
  if (child.status !== 0) throw new Error(`stopped (${child.signal ?? child.status}) at: ${child.stderr.trim().split('\n').slice(-12).join('\n')}`)
  return JSON.parse(child.stdout) as RuleResult[]
}

const FREQS = ['YEARLY', 'MONTHLY', 'WEEKLY', 'DAILY', 'HOURLY', 'MINUTELY', 'SECONDLY']
const PARTS: Record<string, string[]> = {
  INTERVAL: ['0', '2', '7', '24', '36', '1000', '99999999', '9'.repeat(400), '-1', 'x'],
  COUNT: ['0', '3', '99999999', 'x'],
  UNTIL: ['20270110T000000Z', '99991231T235959Z'],
  BYMONTH: ['2', '4,6', '13'],
  BYMONTHDAY: ['29', '30,31', '-31', '32'],
  BYYEARDAY: ['366', '-366', '1,100'],
  BYWEEKNO: ['1', '53', '-53'],
  BYDAY: ['MO', '-1FR', '5MO', '53SU', 'XX'],
  BYHOUR: ['5', '9,17', '24'],
  BYMINUTE: ['30', '0,15,30,45'],
  BYSECOND: ['30', '60'],
  BYSETPOS: ['1', '-1', '5', '366', '0'],
}
/** One generated rule in so many is tried; RULE_LIMITS_EVERY=1 tries all of them (half a minute). */
const EVERY = Number(process.env.RULE_LIMITS_EVERY ?? 6)
const STARTS = ['2027-01-04T09:00:00', '2027-01-01T00:00:00', '2019-06-15T09:07:00', '1900-02-28T23:59:59', '0001-01-01T00:00:00']

/** Every frequency with every two parts, each from another start, and the same with a third part for every eighth. */
function generated(): [string, string][] {
  const parts = Object.entries(PARTS).flatMap(([name, values]) => values.map((value) => ({ name, text: `${name}=${value}` })))
  const out: [string, string][] = []
  for (const freq of FREQS) {
    for (const [i, a] of parts.entries()) {
      for (const [j, b] of parts.slice(i + 1).entries()) {
        if (a.name === b.name) continue
        const n = out.length
        const c = parts[(i * 7 + j * 13 + n) % parts.length]
        const third = n % 8 === 0 && c.name !== a.name && c.name !== b.name ? `;${c.text}` : ''
        out.push([`FREQ=${freq};${a.text};${b.text}${third}`, STARTS[n % STARTS.length]])
      }
    }
  }
  return out
}

const MONDAY = '2027-01-04T09:00:00'

describe('a rule outside the limits', () => {
  it.each([
    ['every 24 hours at another hour', 'FREQ=HOURLY;INTERVAL=24;BYHOUR=5'],
    ['every 2 hours at an odd distance', 'FREQ=HOURLY;INTERVAL=2;BYHOUR=10,12'],
    ['every hour on 30 February', 'FREQ=HOURLY;BYMONTH=2;BYMONTHDAY=30'],
    ['the fifth of one time', 'FREQ=HOURLY;BYSETPOS=5'],
    ['every minute at another minute', 'FREQ=MINUTELY;INTERVAL=60;BYMINUTE=5'],
    ['every second at another second', 'FREQ=SECONDLY;INTERVAL=60;BYSECOND=5'],
    ['an interval that is no number', 'FREQ=YEARLY;INTERVAL=x'],
    ['an interval of 400 digits', `FREQ=DAILY;INTERVAL=${'9'.repeat(400)}`],
    ['an interval backwards', 'FREQ=MONTHLY;INTERVAL=-1'],
    ['every 7 days on another weekday', 'FREQ=DAILY;INTERVAL=7;BYDAY=TU'],
    ['29 February every 4 years from an odd year', 'FREQ=YEARLY;INTERVAL=4;BYMONTH=2;BYMONTHDAY=29'],
    ['every second of a day', `FREQ=DAILY;BYHOUR=${[...Array(24).keys()]};BYMINUTE=${[...Array(60).keys()]};BYSECOND=${[...Array(60).keys()]}`],
  ])('%s: the event is shown once, at its start', (_name, rule) => {
    const [{ event, feed }] = inChild([[rule, MONDAY]])
    expect(event).toEqual([MONDAY])
    expect(feed).toEqual([MONDAY])
  }, LIMIT_MS * 2)

  it('every generated rule is read within the time limit', () => {
    const rules = generated().filter((_, i) => i % EVERY === 0)
    expect(rules.length).toBeGreaterThan(5000 / EVERY)
    const slowest = inChild(rules)
      .map(({ ms }, i) => ({ ms, rule: rules[i].join(' from ') }))
      .sort((a, b) => b.ms - a.ms)[0]
    expect(slowest.ms, slowest.rule).toBeLessThan(perfBudget(2000))
  }, LIMIT_MS * 2)
})

describe('rules as real calendars send them', () => {
  const RULES: [string, string][] = [
    // Google
    ['FREQ=WEEKLY;BYDAY=MO', MONDAY],
    ['FREQ=WEEKLY;WKST=SU;UNTIL=20270122T065959Z;BYDAY=MO,WE,FR', MONDAY],
    ['FREQ=MONTHLY;BYDAY=3WE', '2024-01-17T18:30:00'],
    ['FREQ=MONTHLY;BYDAY=-1FR', '2020-01-31T18:30:00'],
    ['FREQ=DAILY;COUNT=10', MONDAY],
    ['FREQ=WEEKLY;WKST=MO;INTERVAL=2;BYDAY=TU,TH', '2018-09-04T15:00:00'],
    ['FREQ=YEARLY', '1985-01-19T00:00:00'],
    // Apple
    ['FREQ=YEARLY;INTERVAL=1;BYMONTH=1;BYDAY=3MO', '1986-01-20T00:00:00'],
    ['FREQ=MONTHLY;INTERVAL=1;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1', '2022-03-31T09:00:00'],
    ['FREQ=MONTHLY;BYMONTHDAY=1,15', '2021-05-01T08:00:00'],
    ['FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29', '2024-02-29T00:00:00'],
    ['FREQ=YEARLY;INTERVAL=2;BYMONTH=1,7;BYMONTHDAY=31', '2025-01-31T00:00:00'],
    // Outlook and Exchange
    ['FREQ=WEEKLY;UNTIL=20270618T200000Z;INTERVAL=1;BYDAY=MO,TU,WE,TH,FR;WKST=SU', '2026-08-24T08:00:00'],
    ['FREQ=MONTHLY;UNTIL=20280101T140000Z;INTERVAL=3;BYDAY=2TU', '2026-01-13T09:00:00'],
    ['FREQ=MONTHLY;COUNT=60;INTERVAL=1;BYDAY=SU,MO,TU,WE,TH,FR,SA;BYSETPOS=-1', '2023-01-31T12:00:00'],
    ['FREQ=DAILY;INTERVAL=3', '2011-11-11T11:11:00'],
    // Schools, shifts and medicine
    ['FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;BYMONTH=9,10,11,12,1,2,3,4,5,6', '2026-09-01T08:15:00'],
    ['FREQ=DAILY;BYHOUR=8,12,20;BYMINUTE=0', '2027-01-02T08:00:00'],
    ['FREQ=DAILY;BYHOUR=8,20;BYMINUTE=0,30;COUNT=900', '2026-10-01T08:00:00'],
    ['FREQ=HOURLY;INTERVAL=6', '2026-12-30T06:00:00'],
    ['FREQ=HOURLY;INTERVAL=2;BYHOUR=9,11,13,15;BYDAY=MO,TU', '2026-12-28T09:00:00'],
    ['FREQ=YEARLY;BYWEEKNO=2;BYDAY=MO', '2026-01-05T09:00:00'],
    ['FREQ=YEARLY;BYYEARDAY=1,-1', '2020-12-31T09:00:00'],
    ['FREQ=WEEKLY;COUNT=500', '2018-01-06T10:00:00'],
  ]

  it('fall on the days that rrule gives', () => {
    const shown = inChild(RULES)
    for (const [i, [rule, start]] of RULES.entries()) {
      const plain = new RRule({ ...RRule.parseString(rule), dtstart: new Date(`${start}Z`) })
        .between(new Date('2027-01-01T00:00:00Z'), new Date('2027-01-31T23:59:59Z'), true)
        .map((d) => d.toISOString().slice(0, 19))
      expect(shown[i].event, rule).toEqual(plain)
      expect(shown[i].feed, rule).toEqual(plain)
      if (!/BYMONTHDAY=29/.test(rule)) expect(plain.length, rule).toBeGreaterThan(0)
    }
  }, LIMIT_MS * 2)
})

describe('a rule text with a start and a time zone of its own', () => {
  const OWN = 'DTSTART;TZID=America/New_York:20190615T090700'
  const START = '2019-06-15T09:07:00'
  /** Before the rule, after it, and as parts of it. */
  const withOwn = (rule: string) => [`${OWN}\nRRULE:${rule}`, `${rule}\n${OWN}`, `${rule};${OWN}`]

  it.each([
    'FREQ=DAILY',
    'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,SA',
    'FREQ=MONTHLY',
    'FREQ=MONTHLY;BYDAY=-1FR',
    'FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=5',
    'FREQ=HOURLY;INTERVAL=8',
    'FREQ=DAILY;COUNT=3000',
    'FREQ=WEEKLY;UNTIL=20270120T235959Z',
    `FREQ=WEEKLY;COUNT=99999999;BYDAY=SU,MO,TU,WE,TH,FR,SA;BYHOUR=${[...Array(24).keys()]};BYMINUTE=0,15,30,45`,
  ])('%s: the start of the event or task counts, as without them', (rule) => {
    const [plain, ...own] = inChild([rule, ...withOwn(rule)].map((r) => [r, START]))
    expect(plain.event.length).toBeGreaterThan(0)
    expect(plain.parsed).toEqual(plain.event)
    for (const [i, result] of own.entries()) {
      expect({ ...result, ms: 0 }, withOwn(rule)[i]).toEqual({ ...plain, ms: 0 })
      expect(result.ms, withOwn(rule)[i]).toBeLessThan(perfBudget(3000))
    }
  }, LIMIT_MS * 2)
})

describe('one way to read a rule', () => {
  it('only packages/shared/src/utils/rule-dates.ts lets rrule search for dates', () => {
    const roots = [...['app', 'components', 'hooks', 'lib', 'contexts', 'store', 'modules'].map((d) => join(MOBILE, d)), join(MOBILE, '../../packages/shared/src')]
    const files = roots.flatMap((root) => readdirSync(root, { recursive: true }).map((f) => join(root, String(f))))
    const sources = files.filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$|node_modules|rule-dates\.ts$/.test(f))
    expect(sources.length).toBeGreaterThan(500)
    const bad = sources.filter((f) => /new RRule(Set)?\(|RRule\.from(String|Text)|rrulestr\(/.test(readFileSync(f, 'utf8')))
    expect(bad.map((f) => relative(MOBILE, f))).toEqual([])
  })
})
