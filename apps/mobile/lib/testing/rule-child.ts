/**
 * Run by lib/rule-limits.test.ts in a child process (see run-ts.cjs): reads `[rule, start][]` from stdin and sends each
 * one through everything in the app that reads a repeat rule. Before each one it writes the rule to stderr, so that the
 * test can name the one that never came back. At the end it prints what each one gave and how long it took.
 */
import type { EventRecord } from '../db/rows'
import { readCalendarFile } from '../event-import/calendar-file'
import { describeRule } from '../event-repeat'
import { parseCalendar } from '../external-calendar/ics/parse'
import { expandFeedWithin } from '../external-calendar/ics/expand'
import { expandEventRows, isSeriesOccurrence, seriesEndBound, splitRule } from '../recurrence'
import { nextScheduleDay, repeatRule, ruleDays, scheduleOccursOn } from '../task-schedule'

export interface RuleResult {
  /** When the calendar shows the event in the window, as a row of its own and from a feed. */
  event: string[]
  feed: string[]
  ms: number
}

const FROM = '2027-01-01'
const TO = '2027-02-01'

function tryRule(rule: string, start: string): RuleResult {
  const began = performance.now()
  const line = `RRULE:${rule}`
  const row = { id: 'e', title: 'x', start_time: start, end_time: null, recurrence_rule: line, recurrence_parent_id: null, original_start: null, exdates: [] } as unknown as EventRecord
  const event = expandEventRows([row], `${FROM}T00:00:00`, `${TO}T00:00:00`).map((e) => e.start_time)
  isSeriesOccurrence(row, '2027-01-05T09:00:00')
  seriesEndBound(line, start)
  splitRule(line, start, '2027-01-05T09:00:00')
  describeRule(line)

  const task = { recurrence: line, due_date: start.slice(0, 10), created_at: `${start}Z` }
  repeatRule(line)
  ruleDays(line, start.slice(0, 10), FROM, TO)
  nextScheduleDay(task, '2027-01-05', 'UTC')
  scheduleOccursOn(task, '2027-01-05', 'UTC')

  const ics = `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a\r\nSUMMARY:x\r\nDTSTART:${start.replace(/[-:]/g, '')}\r\nRRULE:${rule}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`
  const window = { start: new Date(`${FROM}T00:00:00Z`), end: new Date(`${TO}T00:00:00Z`) }
  const feed = expandFeedWithin(parseCalendar(ics), window, { floatingZone: 'UTC' }).occurrences.map((o) => o.start.toISOString().slice(0, 19))
  readCalendarFile(ics, FROM, 'UTC')
  return { event, feed, ms: performance.now() - began }
}

let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => (input += chunk))
process.stdin.on('end', () => {
  const results = (JSON.parse(input) as [string, string][]).map(([rule, start]) => {
    process.stderr.write(`${rule.slice(0, 200)} from ${start}\n`)
    return tryRule(rule, start)
  })
  process.stdout.write(JSON.stringify(results))
})
