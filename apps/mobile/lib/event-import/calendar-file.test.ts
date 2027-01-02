import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  CALENDAR_CANCELS,
  CALENDAR_CUT_OFF,
  CALENDAR_UNREADABLE,
  MAX_SINGLE_DAYS,
  NOT_A_CALENDAR,
  NO_CALENDAR_EVENTS,
  SHOWN_DAY_BY_DAY,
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
    expect(late.recurrence_rule).toBe('RRULE:FREQ=WEEKLY;UNTIL=20261215T230000Z')
    expect(one('SUMMARY:Days', 'DTSTART;VALUE=DATE:20261201', 'RRULE:FREQ=DAILY;UNTIL=20261205').recurrence_rule).toBe('RRULE:FREQ=DAILY;UNTIL=20261205T235959Z')
    expect(one('SUMMARY:Five', 'DTSTART:20261201T080000', 'RRULE:FREQ=DAILY;COUNT=5').recurrence_rule).toBe('RRULE:FREQ=DAILY;COUNT=5')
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
    expect(notes).toEqual(['This file has 5,001 events. The next 200 are shown.'])
    expect(items).toHaveLength(200)
    expect(items.map((i) => i.values.title)).toContain('Weekly')
    expect(items.filter((i) => i.values.title !== 'Weekly').every((i) => i.values.start_time >= '2026-11-30')).toBe(true)

    expect(found(file(...many(-300, 50))).notes).toEqual(['This file has 350 events. Those that are over are left out.'])
    const old = found(file(...many(-900, -600)))
    expect(old.notes).toEqual(['This file has 300 events. They are all over. The last 200 are shown.'])
    expect(old.items.at(-1)!.values.title).toBe('Day -601')
  })

  it('stops after a while, and says that there is more', () => {
    let clock = 0
    const result = readCalendarFile(file(...Array.from({ length: 50 }, (_, i) => event(`SUMMARY:S${i}`, 'DTSTART:20261201T080000', 'RRULE:FREQ=DAILY'))), TODAY, HOME, () => (clock += 500))
    expect(result).toMatchObject({ kind: 'events', notes: ['Only the first 8 events are shown.'] })
  })
})
