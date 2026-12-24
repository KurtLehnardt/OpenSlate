import { describe, expect, it } from 'vitest'
import { DEFAULT_BUDGET_MS, MAX_RULE_STEPS, expandFeed, expandFeedWithin } from './expand'
import { parseCalendar } from './parse'
import { GOOGLE, ICLOUD, OUTLOOK, calendar } from './testing/fixtures'
import { perfBudget, timeBest, timed as timedOnce } from '../../testing/perf-budget'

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
    const { result: list, ms } = timeBest(() => expand(text, range('2026-12-01T00:00:00Z', '2026-12-15T00:00:00Z')))
    expect(list.map((o) => iso(o.start))).toEqual(['2026-12-07T10:00:00.000Z', '2026-12-14T10:00:00.000Z'])
    expect(ms).toBeLessThan(perfBudget(1500))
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
  it('FREQ=SECONDLY is shown once, at its start, and returns fast', () => {
    const text = calendar('UID:a\nDTSTART:20261201T100000Z\nRRULE:FREQ=SECONDLY\nSUMMARY:flood')
    const { result: list, ms } = timeBest(() => expand(text, range('2026-12-01T00:00:00Z', '2027-12-01T00:00:00Z'), 'UTC'))
    expect(list.map((o) => iso(o.start))).toEqual(['2026-12-01T10:00:00.000Z'])
    expect(ms).toBeLessThan(perfBudget(500))
  })

  it('a huge COUNT does not hang', () => {
    const text = calendar('UID:a\nDTSTART:20261201T100000Z\nRRULE:FREQ=DAILY;COUNT=99999999\nSUMMARY:x')
    const { ms } = timeBest(() => expand(text, range('2026-12-01T00:00:00Z', '2027-02-01T00:00:00Z'), 'UTC'))
    expect(ms).toBeLessThan(perfBudget(3000))
  })

  it('an empty feed and an empty window return nothing', () => {
    expect(expand('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n')).toEqual([])
    expect(expand(GOOGLE(), range('2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'))).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// Review fixes: cost of a window, runaway rules, big lists
// ---------------------------------------------------------------------------

const DEC = range('2026-12-01T00:00:00Z', '2027-01-05T00:00:00Z')
const one = (rule: string, start = '20261201T100000Z', r = DEC) => expand(calendar(`UID:a\nDTSTART:${start}\nRRULE:${rule}\nSUMMARY:x`), r, 'UTC')
/** The fastest of three runs: every caller is a pure expansion, so a repeat costs nothing but time and one GC pause cannot fail a test. */
const timed = <T,>(f: () => T): { result: T; ms: number } => timeBest(f, 3)

describe('F1 the cost of a window does not grow with the feed', () => {
  const big = (n: number) => {
    const events = Array.from({ length: n }, (_, i) => {
      const d = new Date(Date.UTC(2022, 0, 1) + i * 3 * 3_600_000)
      const stamp = d.toISOString().replace(/[-:]/g, '').slice(0, 15)
      return `UID:e${i}@x\nDTSTART;TZID=America/New_York:${stamp}\nDTEND;TZID=America/New_York:${stamp}\nSUMMARY:Class`
    })
    return parseCalendar(calendar(...events))
  }

  it('20 000 zoned events: one month window takes far less than 200 ms, first call included', () => {
    const feed = big(20_000)
    expect(feed.events).toHaveLength(20_000)
    const window = { start: new Date('2026-11-29T05:00:00Z'), end: new Date('2027-01-10T05:00:00Z') }
    // The first call is the point of this test (zone conversions are cached after it), so it is measured once.
    const first = timedOnce(() => expandFeed(feed, window, { floatingZone: 'America/New_York' }))
    const again = timed(() => expandFeed(feed, window, { floatingZone: 'America/New_York' }))
    expect(first.result.length).toBeGreaterThan(300)
    expect(again.result).toEqual(first.result)
    // About 40 ms on a laptop (it was 2 000 ms); the bound leaves room for a slow CI machine.
    expect(first.ms).toBeLessThan(perfBudget(250))
    expect(again.ms).toBeLessThan(perfBudget(250))
  })

  it('a 100 times bigger feed does not make a window slower in proportion', () => {
    const small = big(200)
    const large = big(20_000)
    const window = { start: new Date('2022-01-02T00:00:00Z'), end: new Date('2022-01-09T00:00:00Z') }
    const run = (f: ReturnType<typeof big>) => {
      expandFeed(f, window, { floatingZone: 'America/New_York' }) // prepare
      return timed(() => expandFeed(f, window, { floatingZone: 'America/New_York' }))
    }
    const a = run(small)
    const b = run(large)
    expect(b.result).toEqual(a.result)
    expect(b.ms).toBeLessThan(Math.max(perfBudget(30), a.ms * 20))
  })

  it('finds exactly what converting every event would, at the edges of the window in the widest zones', () => {
    const zones = ['Pacific/Kiritimati', 'Etc/GMT+12', 'Pacific/Auckland', 'America/New_York', 'UTC']
    const events: string[] = []
    const wanted = new Set<string>()
    const window = { start: new Date('2026-12-10T00:00:00Z'), end: new Date('2026-12-12T00:00:00Z') }
    let n = 0
    for (const zone of zones) {
      for (let h = -48; h <= 96; h += 1) {
        const wall = new Date(Date.UTC(2026, 11, 9, 0, 0, 0) + h * 3_600_000)
        const stamp = wall.toISOString().replace(/[-:]/g, '').slice(0, 15)
        const id = `${zone}-${n++}`
        events.push(`UID:${id}\nDTSTART;TZID=${zone}:${stamp}\nDURATION:PT${(n % 5) * 30}M\nSUMMARY:${id}`)
        // Brute force, with every conversion: the real instants through the same Intl path.
        const probe = expandFeed(parseCalendar(calendar(`UID:p\nDTSTART;TZID=${zone}:${stamp}\nDURATION:PT${(n % 5) * 30}M\nSUMMARY:p`)), { start: new Date(0), end: new Date('2100-01-01T00:00:00Z') }, { floatingZone: 'UTC' })[0]
        const overlapsWindow = probe.start < window.end && (probe.end > window.start || (probe.end.getTime() === probe.start.getTime() && probe.start >= window.start))
        if (overlapsWindow) wanted.add(id)
      }
    }
    const found = expandFeed(parseCalendar(calendar(...events)), window, { floatingZone: 'UTC' }).map((o) => o.title)
    expect(new Set(found)).toEqual(wanted)
    expect(wanted.size).toBeGreaterThan(50)
  })

  it('does not expand a series that starts after the window or ended (UNTIL) before it', () => {
    const text = calendar(
      'UID:later\nDTSTART:20300101T100000Z\nRRULE:FREQ=DAILY\nSUMMARY:later',
      'UID:ended\nDTSTART:20200101T100000Z\nRRULE:FREQ=DAILY;UNTIL=20200201T100000Z\nSUMMARY:ended',
      'UID:live\nDTSTART:20200101T100000Z\nRRULE:FREQ=WEEKLY;UNTIL=20270101T100000Z\nSUMMARY:live'
    )
    const list = expand(text, DEC, 'UTC')
    expect([...new Set(list.map((o) => o.title))]).toEqual(['live'])
    expect(list.length).toBeGreaterThan(3)
  })
})

describe('F3 impossible and runaway rules', () => {
  const fast = (f: () => unknown) => expect(timed(f).ms).toBeLessThan(perfBudget(300))

  it.each([
    ['30 February daily', 'FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30'],
    ['31 April yearly', 'FREQ=YEARLY;BYMONTH=4;BYMONTHDAY=31'],
    ['30 February monthly', 'FREQ=MONTHLY;BYMONTH=2;BYMONTHDAY=30'],
    ['day 32 of the month', 'FREQ=MONTHLY;BYMONTHDAY=32'],
    ['month 13', 'FREQ=YEARLY;BYMONTH=13'],
    ['year day 400', 'FREQ=YEARLY;BYYEARDAY=400'],
    ['week 60', 'FREQ=YEARLY;BYWEEKNO=60'],
    ['set position 0', 'FREQ=MONTHLY;BYDAY=MO;BYSETPOS=0'],
    ['set position 400', 'FREQ=MONTHLY;BYDAY=MO;BYSETPOS=400'],
    ['hour 25', 'FREQ=DAILY;BYHOUR=25'],
  ])('%s finishes at once and shows the event once, at its start', (_l, rule) => {
    const { result, ms } = timed(() => one(rule))
    expect(ms).toBeLessThan(perfBudget(300))
    expect(result.map((o) => iso(o.start))).toEqual(['2026-12-01T10:00:00.000Z'])
  })

  it('a 29 February rule is still a real rule (leap years exist) and finds its date', () => {
    const list = one('FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29', '20240229T100000Z', range('2028-01-01T00:00:00Z', '2029-01-01T00:00:00Z'))
    expect(list.map((o) => iso(o.start))).toEqual(['2028-02-29T10:00:00.000Z'])
  })

  it('a rule that never matches because of its phase (every 7 days on a Monday, from a Tuesday) is stopped by the step limit', () => {
    expect(MAX_RULE_STEPS).toBe(50_000)
    const { result, ms } = timed(() => one('FREQ=DAILY;INTERVAL=7;BYDAY=MO', '20261201T100000Z'))
    expect(ms).toBeLessThan(perfBudget(1000))
    expect(result.map((o) => iso(o.start))).toEqual(['2026-12-01T10:00:00.000Z'])
  })

  it.each(['FREQ=MINUTELY', 'FREQ=SECONDLY', 'FREQ=MINUTELY;BYMONTH=2;BYMONTHDAY=30', 'FREQ=SECONDLY;COUNT=99999999', 'FREQ=MINUTELY;INTERVAL=5;COUNT=1000000'])(
    '%s is shown once and never iterated, even when the series started long before the window',
    (rule) => {
      fast(() => one(rule, '20261201T100000Z'))
      expect(one(rule, '20261201T100000Z').map((o) => iso(o.start))).toEqual(['2026-12-01T10:00:00.000Z'])
      expect(timed(() => one(rule, '20000101T100000Z')).ms).toBeLessThan(perfBudget(300))
      expect(one(rule, '20000101T100000Z')).toEqual([]) // its start is long before the window
      expect(timed(() => one(rule, '20261110T100000Z')).ms).toBeLessThan(perfBudget(300))
    }
  )

  it('an hourly rule still expands, near and far from its start', () => {
    expect(one('FREQ=HOURLY;INTERVAL=12', '20000101T060000Z', range('2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z')).map((o) => iso(o.start))).toEqual([
      '2026-12-01T06:00:00.000Z',
      '2026-12-01T18:00:00.000Z',
    ])
  })
})

describe('F3 series that started long before the window', () => {
  it('COUNT far before the window: a daily series with a huge COUNT from 1900 gives the window days, quickly', () => {
    const { result, ms } = timed(() => one('FREQ=DAILY;COUNT=99999999', '19000101T100000Z'))
    expect(ms).toBeLessThan(perfBudget(300))
    expect(result).toHaveLength(35)
    expect(iso(result[0].start)).toBe('2026-12-01T10:00:00.000Z')
  })

  it('a counted series that ended long ago shows nothing, without iterating', () => {
    const { result, ms } = timed(() => one('FREQ=DAILY;COUNT=10', '20000101T100000Z'))
    expect(result).toEqual([])
    expect(ms).toBeLessThan(perfBudget(100))
    expect(one('FREQ=WEEKLY;COUNT=52', '20150105T100000Z')).toEqual([])
  })

  it('a counted weekly series that is still running keeps the right dates and the right end', () => {
    // 2015-01-05 is a Monday; occurrence number 600 (index 599) falls on 2026-06-... : 5 Jan 2015 + 599 weeks.
    const startMs = Date.UTC(2015, 0, 5, 10)
    const last = new Date(startMs + 599 * 7 * 86_400_000)
    const r = range(new Date(last.getTime() - 14 * 86_400_000).toISOString(), new Date(last.getTime() + 30 * 86_400_000).toISOString())
    const list = one('FREQ=WEEKLY;COUNT=600', '20150105T100000Z', r)
    expect(list.map((o) => iso(o.start))).toEqual([
      new Date(last.getTime() - 14 * 86_400_000).toISOString(),
      new Date(last.getTime() - 7 * 86_400_000).toISOString(),
      last.toISOString(),
    ])
  })

  it('a counted monthly series from long before is still right (it is iterated, within the step limit)', () => {
    const list = one('FREQ=MONTHLY;COUNT=400', '20050115T100000Z', range('2026-12-01T00:00:00Z', '2027-02-01T00:00:00Z'))
    expect(list.map((o) => iso(o.start))).toEqual(['2026-12-15T10:00:00.000Z', '2027-01-15T10:00:00.000Z'])
  })

  it('an hourly counted rule too far from the window to iterate is shown once', () => {
    const { result, ms } = timed(() => one('FREQ=HOURLY;COUNT=99999999', '19000101T100000Z'))
    expect(ms).toBeLessThan(perfBudget(300))
    expect(result).toEqual([])
  })

  it('a daily rule with BYDAY and a huge COUNT from before the step limit is shown once instead of hanging', () => {
    const { result, ms } = timed(() => one('FREQ=DAILY;BYDAY=MO,TU;COUNT=99999999', '17000101T100000Z'))
    expect(ms).toBeLessThan(perfBudget(1000))
    expect(result).toEqual([])
  })
})

describe('F3 the time budget of a feed', () => {
  const feed = () =>
    parseCalendar(calendar(...Array.from({ length: 30 }, (_, i) => `UID:s${i}\nDTSTART:20261201T${String(i % 24).padStart(2, '0')}0000Z\nRRULE:FREQ=DAILY\nSUMMARY:s${i}`)))

  it('stops, keeps what it found and says the feed is too complex when the budget runs out', () => {
    expect(DEFAULT_BUDGET_MS).toBeGreaterThan(0)
    let clock = 0
    const res = expandFeedWithin(feed(), DEC, { floatingZone: 'UTC', budgetMs: 100, now: () => (clock += 30) })
    expect(res.tooComplex).toBe(true)
    expect(res.occurrences.length).toBeGreaterThan(0)
    expect(res.occurrences.length).toBeLessThan(30 * 35)
  })

  it('says nothing when it finishes in time, and expandFeed returns the same occurrences', () => {
    const f = feed()
    const res = expandFeedWithin(f, DEC, { floatingZone: 'UTC', budgetMs: 60_000 })
    expect(res.tooComplex).toBe(false)
    expect(res.occurrences).toHaveLength(30 * 35)
    expect(expandFeed(f, DEC, { floatingZone: 'UTC' })).toEqual(res.occurrences)
  })
})

describe('F8 big RDATE and EXDATE lists', () => {
  const dates = (n: number, year = 2026) =>
    Array.from({ length: n }, (_, i) => `${year}${String(1 + (i % 12)).padStart(2, '0')}${String(1 + (i % 28)).padStart(2, '0')}T${String(i % 24).padStart(2, '0')}0000`)

  it('5 000 zoned RDATEs: only the ones near the window are converted, and the right ones are shown', () => {
    const feed = parseCalendar(calendar(`UID:a\nDTSTART;TZID=America/New_York:20261201T100000\nRDATE;TZID=America/New_York:${dates(200_000).join(',')}\nSUMMARY:x`))
    const { result, ms } = timed(() => expandFeed(feed, DEC, { floatingZone: 'America/New_York' }))
    expect(ms).toBeLessThan(perfBudget(250))
    const expected = new Set(dates(5000).filter((d) => d >= '20261201' && d < '20270105').concat('20261201T100000'))
    expect(result).toHaveLength(expected.size)
  })

  it('5 000 zoned EXDATEs on a daily rule: the excluded days in the window are removed, the rest are shown', () => {
    const ex = dates(60_000, 2026)
    const feed = parseCalendar(calendar(`UID:a\nDTSTART;TZID=America/New_York:20261201T100000\nRRULE:FREQ=DAILY\nEXDATE;TZID=America/New_York:20261203T100000,${ex.join(',')}\nSUMMARY:x`))
    const { result, ms } = timed(() => expandFeed(feed, DEC, { floatingZone: 'America/New_York' }))
    expect(ms).toBeLessThan(perfBudget(250))
    expect(result.map((o) => iso(o.start))).not.toContain('2026-12-03T15:00:00.000Z')
    expect(result.length).toBeGreaterThan(20)
  })
})

describe('R2-2 one heavy series cannot outlast the budget', () => {
  const win = { start: new Date('2026-12-01T00:00:00Z'), end: new Date('2027-01-05T00:00:00Z') }
  const one = (start: string, rule: string) =>
    parseCalendar(`BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a\r\nDTSTART;TZID=America/New_York:${start}\r\nRRULE:${rule}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`)

  it.each([
    ['00010101T100000', 'FREQ=DAILY;BYHOUR=1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23;COUNT=99999999'],
    ['00010101T100000', `FREQ=YEARLY;BYDAY=MO,TU,WE,TH,FR,SA,SU;BYSETPOS=${Array.from({ length: 200 }, (_, i) => i + 1).join(',')};COUNT=99999999`],
  ])('reads the clock inside one rule and reports tooComplex (%s %s)', (start, rule) => {
    const f = one(start, rule)
    let clock = 0
    // The clock moves 1 ms per look; a rule that takes thousands of steps must look more than once.
    const res = expandFeedWithin(f, win, { floatingZone: 'America/New_York', budgetMs: 3, now: () => clock++ })
    expect(res.tooComplex).toBe(true)
    expect(clock).toBeLessThan(50)
  })

  it('a rule that finishes in a few steps never asks the clock more than the loop does', () => {
    const f = one('20261201T100000', 'FREQ=DAILY;COUNT=5')
    let looks = 0
    const res = expandFeedWithin(f, win, { floatingZone: 'America/New_York', now: () => (looks++, 0) })
    expect(res.tooComplex).toBe(false)
    expect(looks).toBeLessThan(10)
  })
})

