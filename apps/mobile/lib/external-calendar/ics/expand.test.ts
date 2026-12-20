import { describe, expect, it } from 'vitest'
import { expandFeed } from './expand'
import { parseCalendar } from './parse'
import { GOOGLE, ICLOUD, OUTLOOK, calendar } from './testing/fixtures'

const range = (a: string, b: string) => ({ start: new Date(a), end: new Date(b) })
const WIDE = range('2026-09-01T00:00:00Z', '2027-04-01T00:00:00Z')
const iso = (d: Date) => d.toISOString()
const summary = (list: ReturnType<typeof expandFeed>) => list.map((o) => `${o.title} ${iso(o.start)} ${iso(o.end)}${o.allDay ? ' allday' : ''}`)
const expand = (text: string, r = WIDE, zone = 'America/Chicago') => expandFeed(parseCalendar(text), r, { floatingZone: zone })

describe('R3.4 / R3.5 / R3.6 Google-style series, overrides and cancellations', () => {
  const list = expand(GOOGLE())
  const practice = list.filter((o) => o.title.startsWith('Practice'))

  it('expands the weekly series at the same clock time across the November DST change', () => {
    expect(summary(practice)).toEqual([
      'Practice 2026-10-05T21:00:00.000Z 2026-10-05T22:00:00.000Z', // EDT
      'Practice 2026-10-12T21:00:00.000Z 2026-10-12T22:00:00.000Z',
      // 19 Oct is an EXDATE
      'Practice (moved) 2026-10-26T22:00:00.000Z 2026-10-26T23:00:00.000Z', // override moved to 18:00
      'Practice 2026-11-02T22:00:00.000Z 2026-11-02T23:00:00.000Z', // EST: 17:00 is now 22:00Z
      // 9 Nov is cancelled
    ])
  })

  it('shows an all-day multi-day event from midnight to the midnight after its last day, in the household zone', () => {
    const e = list.find((o) => o.title === 'Autumn break')!
    expect(e.allDay).toBe(true)
    expect(iso(e.start)).toBe('2026-11-23T06:00:00.000Z') // 00:00 in America/Chicago (CST)
    expect(iso(e.end)).toBe('2026-11-28T06:00:00.000Z')
  })

  it('an all-day event follows the household zone, a timed UTC event does not', () => {
    const ny = expand(GOOGLE(), WIDE, 'Pacific/Auckland')
    expect(iso(ny.find((o) => o.title === 'Autumn break')!.start)).toBe('2026-11-22T11:00:00.000Z') // 00:00 NZDT is UTC+13
    expect(iso(ny.find((o) => o.title.startsWith('Dentist'))!.start)).toBe('2026-12-01T15:00:00.000Z')
  })

  it('all-day events can be read in another zone than floating times (the device zone)', () => {
    const feed = parseCalendar(GOOGLE())
    const list = expandFeed(feed, WIDE, { floatingZone: 'America/Chicago', allDayZone: 'Pacific/Auckland' })
    expect(iso(list.find((o) => o.title === 'Autumn break')!.start)).toBe('2026-11-22T11:00:00.000Z')
    expect(iso(list.find((o) => o.title === 'Autumn break')!.end)).toBe('2026-11-27T11:00:00.000Z')
  })

  it('carries title, notes and location through', () => {
    const e = list.find((o) => o.title === 'Dentist, Dr. Example')!
    expect(e).toMatchObject({ notes: 'Bring forms, card; ask about\nbraces', location: 'Main St, Suite 4', allDay: false })
    expect(iso(e.end)).toBe('2026-12-01T16:00:00.000Z')
  })

  it('gives every occurrence a distinct stable id', () => {
    const ids = list.map((o) => o.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(expand(GOOGLE()).map((o) => o.id)).toEqual(ids)
  })

  it('a cancelled series and a cancelled single event show nothing', () => {
    const text = calendar(
      'UID:s\nDTSTART:20261201T100000Z\nRRULE:FREQ=DAILY;COUNT=3\nSTATUS:CANCELLED\nSUMMARY:series',
      'UID:t\nDTSTART:20261201T100000Z\nSTATUS:CANCELLED\nSUMMARY:single',
      'UID:u\nDTSTART:20261201T100000Z\nSTATUS:TENTATIVE\nSUMMARY:tentative stays'
    )
    expect(expand(text).map((o) => o.title)).toEqual(['tentative stays'])
  })
})

describe('R3.7 only occurrences overlapping the window are returned', () => {
  it('a multi-day event that starts before the window and ends inside it is returned', () => {
    const r = range('2026-11-25T12:00:00Z', '2026-11-26T12:00:00Z')
    expect(expand(GOOGLE(), r).map((o) => o.title)).toEqual(['Autumn break'])
  })

  it('the window end is exclusive and the event end is exclusive', () => {
    expect(expand(GOOGLE(), range('2026-11-20T00:00:00Z', '2026-11-23T06:00:00Z'))).toEqual([])
    expect(expand(GOOGLE(), range('2026-11-28T06:00:00Z', '2026-11-29T06:00:00Z'))).toEqual([])
    expect(expand(GOOGLE(), range('2026-11-28T05:59:59Z', '2026-11-29T06:00:00Z'))).toHaveLength(1)
  })

  it('an override moved into the window from outside it is shown, and its original slot is not', () => {
    const text = calendar(
      'UID:w\nDTSTART:20261005T100000Z\nDTEND:20261005T110000Z\nRRULE:FREQ=WEEKLY;COUNT=4\nSUMMARY:Weekly',
      'UID:w\nRECURRENCE-ID:20261012T100000Z\nDTSTART:20261008T150000Z\nDTEND:20261008T160000Z\nSUMMARY:Weekly (early)'
    )
    const r = range('2026-10-07T00:00:00Z', '2026-10-10T00:00:00Z')
    expect(summary(expand(text, r))).toEqual(['Weekly (early) 2026-10-08T15:00:00.000Z 2026-10-08T16:00:00.000Z'])
    expect(expand(text, range('2026-10-11T00:00:00Z', '2026-10-14T00:00:00Z'))).toEqual([])
  })

  it('an old weekly series with no end expands only the window, quickly', () => {
    const text = calendar('UID:old\nDTSTART:20150105T100000Z\nDTEND:20150105T110000Z\nRRULE:FREQ=WEEKLY;BYDAY=MO\nSUMMARY:Old')
    const started = Date.now()
    const list = expand(text, range('2026-12-01T00:00:00Z', '2026-12-15T00:00:00Z'))
    expect(list.map((o) => iso(o.start))).toEqual(['2026-12-07T10:00:00.000Z', '2026-12-14T10:00:00.000Z'])
    expect(Date.now() - started).toBeLessThan(1500)
  })
})

describe('R3.2 / R3.3 / R3.4 iCloud-style floating and all-day events', () => {
  it('reads floating times in the household zone, and the same feed moves with the zone', () => {
    const denver = expand(ICLOUD(), WIDE, 'America/Denver').filter((o) => o.title === 'Morning bell')
    expect(denver.map((o) => iso(o.start))).toEqual(['2026-10-14T14:30:00.000Z', '2026-10-15T14:30:00.000Z', '2026-10-16T14:30:00.000Z'])
    expect(iso(denver[0].end)).toBe('2026-10-14T21:00:00.000Z')
    const paris = expand(ICLOUD(), WIDE, 'Europe/Paris').filter((o) => o.title === 'Morning bell')
    expect(iso(paris[0].start)).toBe('2026-10-14T06:30:00.000Z')
  })

  it('expands a yearly all-day rule into the requested window only', () => {
    const list = expand(ICLOUD(), range('2027-03-01T00:00:00Z', '2027-03-10T00:00:00Z'), 'America/Denver')
    expect(summary(list)).toEqual(['Founders Day 2027-03-04T07:00:00.000Z 2027-03-05T07:00:00.000Z allday'])
  })

  it('adds RDATE dates to the series', () => {
    const list = expand(ICLOUD(), WIDE, 'America/Denver').filter((o) => o.title === 'Book fair')
    expect(list.map((o) => iso(o.start))).toEqual(['2026-10-20T06:00:00.000Z', '2026-10-27T06:00:00.000Z', '2026-11-03T07:00:00.000Z'])
    expect(list.every((o) => o.allDay)).toBe(true)
  })

  it('uses DURATION for the end of an all-day and a timed event', () => {
    const list = expand(ICLOUD(), WIDE, 'America/Denver')
    const staff = list.find((o) => o.title === 'Staff day')!
    expect(iso(staff.start)).toBe('2026-10-12T06:00:00.000Z')
    expect(iso(staff.end)).toBe('2026-10-13T06:00:00.000Z')
    const assembly = list.find((o) => o.title === 'Assembly')!
    expect(iso(assembly.end)).toBe('2026-10-15T18:30:00.000Z')
  })

  it('gives an all-day event with no end a length of one day and a timed event with no end no length', () => {
    const list = expand(calendar('UID:a\nDTSTART;VALUE=DATE:20261201\nSUMMARY:d', 'UID:b\nDTSTART:20261201T100000Z\nSUMMARY:t'), WIDE, 'UTC')
    expect(summary(list)).toEqual([
      'd 2026-12-01T00:00:00.000Z 2026-12-02T00:00:00.000Z allday',
      't 2026-12-01T10:00:00.000Z 2026-12-01T10:00:00.000Z',
    ])
  })

  it('treats an end before the start as zero length', () => {
    const list = expand(calendar('UID:a\nDTSTART:20261201T100000Z\nDTEND:20261201T090000Z\nSUMMARY:backwards'))
    expect(list[0].end).toEqual(list[0].start)
  })
})

describe('R3.2 Outlook-style Windows zone names', () => {
  const list = expand(OUTLOOK())

  it('maps Windows names and honours DST on each side', () => {
    const berlin = list.find((o) => o.title === 'Berlin sync')!
    expect(iso(berlin.start)).toBe('2026-10-14T07:00:00.000Z') // CEST, UTC+2
    const eastern = list.find((o) => o.title === 'Eastern call')!
    expect(iso(eastern.start)).toBe('2026-10-20T18:00:00.000Z') // EDT, UTC+... 14:00 - (-4)
  })

  it('expands "first Tuesday of the month" with an UNTIL in UTC that matches the last occurrence', () => {
    const reviews = list.filter((o) => o.title === 'Monthly review')
    expect(reviews.map((o) => iso(o.start))).toEqual([
      '2026-10-06T17:00:00.000Z', // PDT
      '2026-11-03T18:00:00.000Z', // PST
      '2026-12-01T18:00:00.000Z',
      '2027-01-05T18:00:00.000Z', // equals UNTIL, so it is included
    ])
  })

  it('reads an unknown zone name as floating in the household zone, with a warning', () => {
    const feed = parseCalendar(OUTLOOK())
    const out = expandFeed(feed, WIDE, { floatingZone: 'America/Chicago' })
    const e = out.find((o) => o.title === 'Unknown zone event')!
    expect(iso(e.start)).toBe('2026-10-21T14:00:00.000Z') // 09:00 CDT
    expect(feed.warnings.join(' ')).toMatch(/time zone/i)
  })

  it('uses X-LIC-LOCATION from the feed for a custom zone id', () => {
    const text = [
      'BEGIN:VCALENDAR',
      'BEGIN:VTIMEZONE',
      'TZID:Custom Zone 7',
      'X-LIC-LOCATION:Europe/Paris',
      'END:VTIMEZONE',
      'BEGIN:VEVENT',
      'UID:a',
      'DTSTART;TZID=Custom Zone 7:20261014T090000',
      'SUMMARY:Hinted',
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ].join('\r\n')
    expect(iso(expand(text)[0].start)).toBe('2026-10-14T07:00:00.000Z')
  })
})

describe('R3.4 recurrence details', () => {
  const daily = (rule: string, extra = '') => `UID:a\nDTSTART:20261201T100000Z\nDTEND:20261201T110000Z\nRRULE:${rule}\n${extra}SUMMARY:x`
  const starts = (text: string, r = WIDE) => expand(text, r, 'UTC').map((o) => iso(o.start).slice(0, 10))

  it('COUNT, INTERVAL and UNTIL (date and UTC forms)', () => {
    expect(starts(calendar(daily('FREQ=DAILY;COUNT=3')))).toEqual(['2026-12-01', '2026-12-02', '2026-12-03'])
    expect(starts(calendar(daily('FREQ=DAILY;INTERVAL=3;COUNT=3')))).toEqual(['2026-12-01', '2026-12-04', '2026-12-07'])
    expect(starts(calendar(daily('FREQ=DAILY;UNTIL=20261203T100000Z')))).toEqual(['2026-12-01', '2026-12-02', '2026-12-03'])
    const allDay = 'UID:a\nDTSTART;VALUE=DATE:20261201\nRRULE:FREQ=DAILY;UNTIL=20261203\nSUMMARY:x'
    expect(starts(calendar(allDay))).toEqual(['2026-12-01', '2026-12-02', '2026-12-03'])
  })

  it('weekly BYDAY and monthly by position', () => {
    expect(starts(calendar(daily('FREQ=WEEKLY;BYDAY=TU,TH;COUNT=4')))).toEqual(['2026-12-01', '2026-12-03', '2026-12-08', '2026-12-10'])
    const monthly = 'UID:a\nDTSTART:20261225T100000Z\nRRULE:FREQ=MONTHLY;BYDAY=-1FR;COUNT=3\nSUMMARY:x'
    expect(starts(calendar(monthly))).toEqual(['2026-12-25', '2027-01-29', '2027-02-26'])
  })

  it('EXDATE removes by instant, and by day for an all-day event', () => {
    expect(starts(calendar(daily('FREQ=DAILY;COUNT=3', 'EXDATE:20261202T100000Z\n')))).toEqual(['2026-12-01', '2026-12-03'])
    const allDay = 'UID:a\nDTSTART;VALUE=DATE:20261201\nRRULE:FREQ=DAILY;COUNT=3\nEXDATE;VALUE=DATE:20261202\nSUMMARY:x'
    expect(starts(calendar(allDay))).toEqual(['2026-12-01', '2026-12-03'])
  })

  it('a UTC series is not shifted by DST in the household zone', () => {
    const list = expand(calendar(daily('FREQ=WEEKLY;COUNT=2')), range('2026-01-01T00:00:00Z', '2027-12-31T00:00:00Z'), 'America/New_York')
    expect(list.map((o) => iso(o.start))).toEqual(['2026-12-01T10:00:00.000Z', '2026-12-08T10:00:00.000Z'])
  })

  it('a weekly zoned series keeps its wall clock across the spring DST change', () => {
    const text = calendar('UID:a\nDTSTART;TZID=America/New_York:20270301T090000\nDTEND;TZID=America/New_York:20270301T100000\nRRULE:FREQ=WEEKLY;COUNT=3\nSUMMARY:x')
    expect(expand(text).map((o) => iso(o.start))).toEqual(['2027-03-01T14:00:00.000Z', '2027-03-08T14:00:00.000Z', '2027-03-15T13:00:00.000Z'])
  })

  it('an unparseable RRULE shows the event once', () => {
    expect(starts(calendar(daily('FREQ=NONSENSE;;')))).toEqual(['2026-12-01'])
  })
})

describe('R3.8 caps and hostile rules', () => {
  it('FREQ=SECONDLY for a year stops at the per-series cap and returns fast', () => {
    const text = calendar('UID:a\nDTSTART:20261201T100000Z\nRRULE:FREQ=SECONDLY\nSUMMARY:flood')
    const started = Date.now()
    const list = expand(text, range('2026-12-01T00:00:00Z', '2027-12-01T00:00:00Z'), 'UTC')
    expect(list.length).toBeLessThanOrEqual(2000)
    expect(list.length).toBeGreaterThan(0)
    expect(Date.now() - started).toBeLessThan(3000)
  })

  it('a huge COUNT does not hang', () => {
    const text = calendar('UID:a\nDTSTART:20261201T100000Z\nRRULE:FREQ=DAILY;COUNT=99999999\nSUMMARY:x')
    const started = Date.now()
    expand(text, range('2026-12-01T00:00:00Z', '2027-02-01T00:00:00Z'), 'UTC')
    expect(Date.now() - started).toBeLessThan(3000)
  })

  it('an empty feed and an empty window return nothing', () => {
    expect(expand('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n')).toEqual([])
    expect(expand(GOOGLE(), range('2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'))).toEqual([])
  })
})
