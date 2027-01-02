import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { EventRecord } from '../db/rows'
import { expandEventRows, seriesEndBound } from '../recurrence'
import { perfBudget } from '../testing/perf-budget'
import {
  CALENDAR_CANCELS,
  CALENDAR_CUT_OFF,
  CALENDAR_UNREADABLE,
  LAST_DAY_SHOWN,
  MAX_SINGLE_DAYS,
  NOT_A_CALENDAR,
  NO_CALENDAR_EVENTS,
  SHOWN_DAY_BY_DAY,
  SHOWN_FROM_TODAY,
  ZONE_UNKNOWN,
  readCalendarFile,
} from './calendar-file'
import { keptExdates } from './review'

const HOME = 'America/Denver'
const TODAY = '2026-12-01'
const file = (...lines: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...lines, 'END:VCALENDAR'].join('\r\n')
let uid = 0
const event = (...lines: string[]) => ['BEGIN:VEVENT', ...(lines.some((l) => l.startsWith('UID:')) ? [] : [`UID:${++uid}`]), ...lines, 'END:VEVENT'].join('\r\n')
const read = (text: string, today = TODAY) => readCalendarFile(text, today, HOME)
function found(text: string, today = TODAY) {
  const result = read(text, today)
  if (result.kind !== 'events') throw new Error(result.message)
  return result
}
const values = (text: string) => found(text).items.map((item) => item.values)
const starts = (text: string) => values(text).map((v) => v.start_time)

describe('single events of a calendar file', () => {
  it('have the title, the place, the notes and the time on the clock of the household', () => {
    expect(
      values(
        file(
          event('SUMMARY:Match\\, home', 'LOCATION:Field 2', 'DESCRIPTION:Bring water', 'DTSTART:20261212T170000Z', 'DTEND:20261212T183000Z'),
          event('SUMMARY:Call', 'DTSTART;TZID=America/New_York:20261213T120000', 'DURATION:PT30M'),
          event('SUMMARY:Lunch', 'DTSTART:20261214T120000')
        )
      )
    ).toEqual([
      { title: 'Match, home', location: 'Field 2', description: 'Bring water', start_time: '2026-12-12T10:00:00', end_time: '2026-12-12T11:30:00', all_day: false },
      { title: 'Call', location: null, description: null, start_time: '2026-12-13T10:00:00', end_time: '2026-12-13T10:30:00', all_day: false },
      { title: 'Lunch', location: null, description: null, start_time: '2026-12-14T12:00:00', end_time: '2026-12-14T13:00:00', all_day: false },
    ])
  })

  it('all day: the last day is the last one of the event, and not the one after it', () => {
    const days = values(
      file(
        event('SUMMARY:One', 'DTSTART;VALUE=DATE:20261224', 'DTEND;VALUE=DATE:20261225'),
        event('SUMMARY:Three', 'DTSTART;VALUE=DATE:20261226', 'DTEND;VALUE=DATE:20261229'),
        event('SUMMARY:No end', 'DTSTART;VALUE=DATE:20261230')
      )
    )
    expect(days.map((v) => [v.start_time, v.end_time, v.all_day])).toEqual([
      ['2026-12-24T00:00:00', '2026-12-24T23:59:59', true],
      ['2026-12-26T00:00:00', '2026-12-28T23:59:59', true],
      ['2026-12-30T00:00:00', '2026-12-30T23:59:59', true],
    ])
  })

  it('a time zone that nobody knows: the time stays, and the row says so', () => {
    const { items } = found(file(event('SUMMARY:Odd', 'DTSTART;TZID=Planet Nine:20261212T100000'), event('SUMMARY:Fine', 'DTSTART;TZID=W. Europe Standard Time:20261213T180000')))
    expect(items.map((i) => [i.values.start_time, i.warnings])).toEqual([
      ['2026-12-12T10:00:00', [ZONE_UNKNOWN]],
      ['2026-12-13T10:00:00', []],
    ])
  })

  it('everything is ticked, and the days for the duplicate check are there once', () => {
    const { items, days } = found(file(event('SUMMARY:B', 'DTSTART:20261212T120000'), event('SUMMARY:A', 'DTSTART:20261212T090000'), event('SUMMARY:C', 'DTSTART:20261214T090000')))
    expect(items.map((i) => [i.values.title, i.checked, i.userChecked])).toEqual([['A', true, false], ['B', true, false], ['C', true, false]])
    expect(days).toEqual(['2026-12-12', '2026-12-14'])
  })
})

describe('series of a calendar file', () => {
  const one = (...lines: string[]) => {
    const list = values(file(event(...lines)))
    expect(list).toHaveLength(1)
    return list[0]
  }

  it('stay one repeating event, at the time of the household', () => {
    expect(one('SUMMARY:Practice', 'DTSTART;TZID=America/Denver:20261201T170000', 'DTEND;TZID=America/Denver:20261201T180000', 'RRULE:FREQ=WEEKLY;BYDAY=TU,TH')).toMatchObject({
      start_time: '2026-12-01T17:00:00',
      end_time: '2026-12-01T18:00:00',
      recurrence_rule: 'RRULE:FREQ=WEEKLY;BYDAY=TU,TH',
    })
  })

  it('that began years ago or repeat every few years are kept too', () => {
    expect(one('SUMMARY:Birthday', 'DTSTART;VALUE=DATE:19900507', 'RRULE:FREQ=YEARLY').recurrence_rule).toBe('RRULE:FREQ=YEARLY')
    expect(one('SUMMARY:Games', 'DTSTART;VALUE=DATE:20240726', 'RRULE:FREQ=YEARLY;INTERVAL=4').recurrence_rule).toBe('RRULE:FREQ=YEARLY;INTERVAL=4')
  })

  it('end on the same day as in the file', () => {
    // 06:00 UTC on December 16 is 23:00 on December 15 in Denver.
    const late = one('SUMMARY:Late', 'DTSTART;TZID=America/Denver:20261201T230000', 'RRULE:FREQ=WEEKLY;UNTIL=20261216T060000Z')
    expect(late.recurrence_rule).toBe('RRULE:FREQ=WEEKLY;UNTIL=20261215T235959Z')
    expect(one('SUMMARY:Days', 'DTSTART;VALUE=DATE:20261201', 'RRULE:FREQ=DAILY;UNTIL=20261205').recurrence_rule).toBe('RRULE:FREQ=DAILY;UNTIL=20261205T235959Z')
    expect(one('SUMMARY:Five', 'DTSTART:20261201T080000', 'RRULE:FREQ=DAILY;COUNT=5').recurrence_rule).toBe('RRULE:FREQ=DAILY;COUNT=5')
  })

  // The calendars of the device and the words in the row know only the day of UNTIL, so that day must have an event.
  it.each([
    // 16:59:59 in Denver on the 22nd, before the practice at 17:00. Apple writes this when a series is split.
    ['before the start on that day', ['DTSTART;TZID=America/Denver:20261201T170000', 'RRULE:FREQ=WEEKLY;UNTIL=20261222T235959Z'], '20261221', '2026-12-15T17:00:00'],
    ['at the start on that day', ['DTSTART;TZID=America/Denver:20261201T170000', 'RRULE:FREQ=WEEKLY;UNTIL=20261223T000000Z'], '20261222', '2026-12-22T17:00:00'],
    // 08:00 in Tokyo on the 22nd is 16:00 in Denver on the 21st.
    ['a day in a zone to the east', ['DTSTART;TZID=Asia/Tokyo:20261201T080000', 'RRULE:FREQ=WEEKLY;UNTIL=20261222'], '20261221', '2026-12-21T16:00:00'],
    ['an instant in a zone to the east', ['DTSTART;TZID=Asia/Tokyo:20261201T080000', 'RRULE:FREQ=WEEKLY;UNTIL=20261221T225959Z'], '20261220', '2026-12-14T16:00:00'],
    // 20:00 in Honolulu on the 21st is 23:00 in Denver, and 22:00 there is 01:00 on the next day.
    ['a day in a zone to the west', ['DTSTART;TZID=Pacific/Honolulu:20261130T220000', 'RRULE:FREQ=WEEKLY;UNTIL=20261221'], '20261222', '2026-12-22T01:00:00'],
    ['all day', ['DTSTART;VALUE=DATE:20261201', 'RRULE:FREQ=WEEKLY;UNTIL=20261222'], '20261222', '2026-12-22T00:00:00'],
    // The clocks change on March 14: 23:00 UTC is 16:00 before it and 17:00 after it.
    ['after a change of the clocks', ['DTSTART;TZID=America/Denver:20270302T170000', 'RRULE:FREQ=WEEKLY;UNTIL=20270323T230000Z'], '20270323', '2027-03-23T17:00:00'],
    ['just before the start after a change of the clocks', ['DTSTART;TZID=America/Denver:20270302T170000', 'RRULE:FREQ=WEEKLY;UNTIL=20270323T225959Z'], '20270322', '2027-03-16T17:00:00'],
  ])('UNTIL %s', (_name, lines, until, last) => {
    const series = one('SUMMARY:S', ...lines)
    expect(series.recurrence_rule).toBe(`RRULE:FREQ=WEEKLY;UNTIL=${until}T235959Z`)
    expect(seriesEndBound(series.recurrence_rule!, series.start_time)).toBe(`${until.slice(0, 4)}-${until.slice(4, 6)}-${until.slice(6)}T23:59:59`)
    const row = { id: 's', recurrence_parent_id: null, original_start: null, end_time: null, exdates: [], ...series } as unknown as EventRecord
    expect(expandEventRows([row], '2026-12-01T00:00:00', '2027-06-01T00:00:00').at(-1)!.start_time).toBe(last)
  })

  it('begin on the first day that is really shown, so that the file is known when it is shared again', () => {
    const first = (...lines: string[]) => {
      const result = found(file(event('UID:f', 'SUMMARY:Practice', 'DTSTART;TZID=America/Denver:20261201T170000', 'DTEND;TZID=America/Denver:20261201T180000', ...lines)))
      const { start_time, end_time, recurrence_rule, exdates } = result.items.find((i) => i.values.recurrence_rule)!.values
      expect(result.days).toContain(start_time.slice(0, 10))
      return [start_time, end_time, recurrence_rule, exdates]
    }
    const second = ['2026-12-08T17:00:00', '2026-12-08T18:00:00']
    expect(first('RRULE:FREQ=WEEKLY;COUNT=5', 'EXDATE;TZID=America/Denver:20261201T170000')).toEqual([...second, 'RRULE:FREQ=WEEKLY;COUNT=4', undefined])
    expect(first('RRULE:FREQ=WEEKLY', 'EXDATE;TZID=America/Denver:20261201T170000,20261215T170000')).toEqual([...second, 'RRULE:FREQ=WEEKLY', ['2026-12-15T17:00:00']])
    // December 1 is a Tuesday.
    expect(first('RRULE:FREQ=WEEKLY;BYDAY=WE,TH')).toEqual(['2026-12-02T17:00:00', '2026-12-02T18:00:00', 'RRULE:FREQ=WEEKLY;BYDAY=WE,TH', undefined])

    const moved = values(
      file(
        event('UID:m', 'SUMMARY:Practice', 'DTSTART;TZID=America/Denver:20261201T170000', 'RRULE:FREQ=WEEKLY;COUNT=3'),
        event('UID:m', 'SUMMARY:Moved', 'RECURRENCE-ID;TZID=America/Denver:20261201T170000', 'DTSTART;TZID=America/Denver:20261202T170000')
      )
    )
    expect(moved.map((v) => [v.title, v.start_time, v.recurrence_rule])).toEqual([
      ['Moved', '2026-12-02T17:00:00', undefined],
      ['Practice', '2026-12-08T17:00:00', 'RRULE:FREQ=WEEKLY;COUNT=2'],
    ])
  })

  it('leave out the days that the file leaves out, and a moved day is an event of its own', () => {
    const list = values(
      file(
        event('UID:p', 'SUMMARY:Practice', 'DTSTART;TZID=America/Denver:20261201T170000', 'RRULE:FREQ=WEEKLY', 'EXDATE;TZID=America/Denver:20261222T170000'),
        event('UID:p', 'SUMMARY:Practice, moved', 'RECURRENCE-ID;TZID=America/Denver:20261208T170000', 'DTSTART;TZID=America/Denver:20261209T180000'),
        event('UID:p', 'STATUS:CANCELLED', 'RECURRENCE-ID;TZID=America/Denver:20261215T170000', 'DTSTART;TZID=America/Denver:20261215T170000')
      )
    )
    expect(list.map((v) => [v.title, v.start_time, v.exdates])).toEqual([
      ['Practice', '2026-12-01T17:00:00', ['2026-12-08T17:00:00', '2026-12-15T17:00:00', '2026-12-22T17:00:00']],
      ['Practice, moved', '2026-12-09T18:00:00', undefined],
    ])
  })

  it('become single days when the clock of another place moves them', () => {
    // Europe changes its clocks on other days than Denver, and 01:00 there is the day before here.
    const text = file(event('SUMMARY:Call', 'DTSTART;TZID=Europe/Berlin:20270301T010000', 'DURATION:PT1H', 'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=5'))
    expect(starts(text)).toEqual(['2027-02-28T17:00:00', '2027-03-07T17:00:00', '2027-03-14T18:00:00', '2027-03-21T18:00:00', '2027-03-28T17:00:00'])
    expect(found(text).notes).toEqual([SHOWN_DAY_BY_DAY])
    expect(values(text).every((v) => !v.recurrence_rule && v.end_time!.slice(11) > v.start_time.slice(11))).toBe(true)
  })

  it('become single days with listed dates or a rule within the day, and never more than some', () => {
    expect(starts(file(event('SUMMARY:Listed', 'DTSTART:20261201T080000', 'RDATE:20261203T080000,20261209T090000')))).toEqual(['2026-12-01T08:00:00', '2026-12-03T08:00:00', '2026-12-09T09:00:00'])
    expect(starts(file(event('SUMMARY:Hourly', 'DTSTART:20261201T080000', 'RRULE:FREQ=HOURLY')))).toHaveLength(MAX_SINGLE_DAYS)
  })

  it('that are all over are shown when the file is small', () => {
    expect(one('SUMMARY:Old', 'DTSTART:20200107T080000', 'RRULE:FREQ=WEEKLY;COUNT=3').start_time).toBe('2020-01-07T08:00:00')
  })

  it('an unreadable rule: the event is there once', () => {
    expect(starts(file(event('SUMMARY:Never', 'DTSTART:20261201T080000', 'RRULE:FREQ=MONTHLY;BYMONTH=2;BYMONTHDAY=30')))).toEqual(['2026-12-01T08:00:00'])
  })

  it('the left out days move with the start when somebody changes it in the form', () => {
    const before = { title: 'P', start_time: '2026-12-01T17:00:00', recurrence_rule: 'RRULE:FREQ=WEEKLY', exdates: ['2026-12-08T17:00:00'] }
    expect(keptExdates(before, { ...before, start_time: '2026-12-02T18:00:00' })).toEqual(['2026-12-09T18:00:00'])
    expect(keptExdates(before, { ...before, recurrence_rule: null })).toBeUndefined()
  })
})

describe('files of other calendars', () => {
  const fixture = (name: string) => readFileSync(join(import.meta.dirname, '../external-calendar/ics/testing/fixtures', name), 'utf8')
  it.each(['google-style.ics', 'icloud-style.ics', 'outlook-style.ics'])('%s', (name) => {
    const { items } = found(fixture(name), '2026-10-01')
    expect(items.length).toBeGreaterThan(0)
    for (const { values: v } of items) expect(v.end_time! > v.start_time, v.title).toBe(true)
  })
})

describe('a calendar file with a problem', () => {
  const message = (text: string) => {
    const result = read(text)
    return result.kind === 'nothing' ? result.message : result
  }

  it('says in one sentence what it is', () => {
    expect(message('')).toBe(NOT_A_CALENDAR)
    expect(message('%PDF-1.4')).toBe(NOT_A_CALENDAR)
    expect(message(file())).toBe(NO_CALENDAR_EVENTS)
    expect(message('BEGIN:VCALENDAR\r\nBEGIN:VEV')).toBe(CALENDAR_UNREADABLE)
    expect(message(file('METHOD:CANCEL', event('SUMMARY:Match', 'DTSTART:20261212T170000Z')))).toBe(CALENDAR_CANCELS)
    expect(message(file(event('SUMMARY:Match', 'STATUS:CANCELLED', 'DTSTART:20261212T170000Z')))).toBe(CALENDAR_CANCELS)
  })

  it('shows what it can, and says what is missing', () => {
    const cut = file(event('SUMMARY:A', 'DTSTART:20261212T170000Z'), event('SUMMARY:B', 'DTSTART:tomorrow')).replace('END:VCALENDAR', '')
    expect(found(cut).items).toHaveLength(1)
    expect(found(cut).notes).toEqual([CALENDAR_CUT_OFF, '1 event could not be read.'])
  })

  it('of thousands of events shows the next 200, and ignores what is over', () => {
    const day = (n: number) => new Date(Date.UTC(2026, 11, 1 + n)).toISOString().slice(0, 10).replaceAll('-', '')
    const many = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => event(`SUMMARY:Day ${from + i}`, `DTSTART;VALUE=DATE:${day(from + i)}`))
    const { items, notes } = found(file(event('SUMMARY:Weekly', 'DTSTART:20200107T080000', 'RRULE:FREQ=WEEKLY'), ...many(-2000, 3000)))
    expect(notes).toEqual(['This file has 5,001 events. The next 200 are shown, 4,801 are not.'])
    expect(items).toHaveLength(200)
    expect(items.map((i) => i.values.title)).toContain('Weekly')
    expect(items.filter((i) => i.values.title !== 'Weekly').every((i) => i.values.start_time >= '2026-11-30')).toBe(true)

    expect(found(file(...many(-300, 50))).notes).toEqual(['This file has 350 events. 299 are over and not shown.'])
    const old = found(file(...many(-900, -600)))
    expect(old.notes).toEqual(['This file has 300 events. They are all over. The last 200 are shown, 100 are not.'])
    expect(old.items.at(-1)!.values.title).toBe('Day -601')
  })

  it('shows the whole school year of a file in UTC', () => {
    const { items, notes } = found(file(event('SUMMARY:School', 'DTSTART:20261201T150000Z', 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;UNTIL=20270611T235959Z')))
    expect(items).toHaveLength(139)
    expect(items.at(-1)!.values.start_time).toBe('2027-06-11T09:00:00')
    expect(items.flatMap((i) => i.warnings)).toEqual([])
    expect(notes).toEqual([SHOWN_DAY_BY_DAY])
  })

  const daily = (title: string, from = '20261201', rule = 'FREQ=DAILY') => event(`SUMMARY:${title}`, `DTSTART;TZID=Europe/Berlin:${from}T080000`, `RRULE:${rule}`)
  const matches = (n: number) => Array.from({ length: n }, (_, i) => event(`SUMMARY:Match ${i}`, `DTSTART:2027${String(1 + Math.floor(i / 28)).padStart(2, '0')}${String(1 + (i % 28)).padStart(2, '0')}T100000`))

  it('no series takes the place of a single event, and a cut series is named with its last day', () => {
    const { items, notes } = found(file(daily('A'), daily('B'), daily('C'), daily('D'), ...matches(100)))
    expect(items).toHaveLength(200)
    expect(items.filter((i) => i.values.title.startsWith('Match'))).toHaveLength(100)
    expect(notes).toEqual([SHOWN_DAY_BY_DAY, 'Not shown: A after Dec 25, 2026; B after Dec 25, 2026; C after Dec 25, 2026; later days of 1 more.'])
    const last = items.filter((i) => i.warnings.includes(LAST_DAY_SHOWN))
    expect(last.map((i) => [i.values.title, i.values.start_time.slice(0, 10)])).toEqual(['A', 'B', 'C', 'D'].map((title) => [title, '2026-12-25']))
  })

  it('a series that ends gets the room that a short one leaves', () => {
    const { items, notes } = found(file(daily('Long', '20261201', 'FREQ=DAILY;COUNT=300'), daily('Short', '20270301', 'FREQ=WEEKLY;COUNT=5')))
    expect(items.filter((i) => i.values.title === 'Short')).toHaveLength(5)
    expect(items).toHaveLength(200)
    expect(notes).toEqual([SHOWN_DAY_BY_DAY, 'Not shown: Long after Jun 13, 2027.'])
  })

  it('a series that began long ago is shown day by day from today on', () => {
    const { items, notes } = found(file(daily('Old', '20200101')))
    expect([items.length, items[0].values.start_time]).toEqual([MAX_SINGLE_DAYS, '2026-12-01T00:00:00'])
    expect(notes[0]).toBe(SHOWN_FROM_TODAY)
  })

  it('no room at all: the number of missing events has the series too', () => {
    const { items, notes } = found(file(daily('A'), ...matches(200)))
    expect(items).toHaveLength(200)
    expect(notes).toEqual(['This file has 201 events. The next 200 are shown, 1 is not.'])
  })

  it('stops after a while, keeps the single events, and says how many are missing', () => {
    let clock = 0
    const series = Array.from({ length: 50 }, (_, i) => event(`SUMMARY:S${i}`, 'DTSTART:20261201T080000', 'RRULE:FREQ=DAILY'))
    const { items, notes } = readCalendarFile(file(...series, ...matches(30)), TODAY, HOME, () => (clock += 20)) as Extract<ReturnType<typeof read>, { kind: 'events' }>
    expect(items.filter((i) => i.values.title.startsWith('Match'))).toHaveLength(30)
    const shown = items.length - 30
    expect(shown).toBeGreaterThan(0)
    expect(shown).toBeLessThan(50)
    expect(notes).toEqual([`${50 - shown} of 80 events are not shown.`])
  })

  it.each([
    ['rules that never match', () => Array.from({ length: 300 }, (_, i) => event(`SUMMARY:S${i}`, 'DTSTART:20261201T080000', 'RRULE:FREQ=DAILY;BYMONTH=2;BYMONTHDAY=29;BYDAY=MO'))],
    [
      'thousands of left out days',
      () => {
        const out = Array.from({ length: 5000 }, (_, i) => new Date(Date.UTC(2026, 11, 1 + i, 8)).toISOString().replace(/[-:]|\.\d+/g, '')).join(',')
        return Array.from({ length: 50 }, (_, i) => event(`SUMMARY:S${i}`, 'DTSTART;TZID=Europe/Berlin:20261201T090000', 'RRULE:FREQ=DAILY', `EXDATE:${out}`))
      },
    ],
  ])('a hostile file does not hold the screen: %s', (_name, hostile) => {
    const text = file(...hostile(), ...matches(3))
    const began = Date.now()
    const { items } = found(text)
    // The limit is 2 seconds, and one step can take longer.
    expect(Date.now() - began).toBeLessThan(perfBudget(4000))
    expect(items.filter((i) => i.values.title.startsWith('Match'))).toHaveLength(3)
  })
})
