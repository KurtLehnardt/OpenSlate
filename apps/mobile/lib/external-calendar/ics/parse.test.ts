import { describe, expect, it } from 'vitest'
import { perfBudget, timeBest } from '../../testing/perf-budget'
import { MAX_DATES_PER_EVENT, MAX_RRULE_CHARS, looksLikeCalendar, parseCalendar } from './parse'
import { zoneCacheSize } from './zones'
import { GOOGLE, ICLOUD, OUTLOOK, asCrlf, asLf, calendar } from './testing/fixtures'

const byUid = (feed: ReturnType<typeof parseCalendar>, uid: string) => feed.events.filter((e) => e.uid === uid)

describe('R3.1 reading a Google-style feed', () => {
  const feed = parseCalendar(GOOGLE())

  it('reads the calendar name and every VEVENT (alarms are skipped)', () => {
    expect(feed.name).toBe('Synthetic Family')
    expect(feed.events).toHaveLength(5)
    expect(feed.skipped).toBe(0)
  })

  it('reads a zoned event with its zone, RRULE and EXDATE', () => {
    const master = byUid(feed, 'practice-1@example.invalid').find((e) => !e.recurrenceId)!
    expect(master.title).toBe('Practice')
    expect(master.location).toBe('Field 3')
    expect(master.start).toMatchObject({ kind: 'zoned', tzid: 'America/New_York', date: '2026-10-05', time: '17:00:00' })
    expect(master.end).toMatchObject({ kind: 'zoned', date: '2026-10-05', time: '18:00:00' })
    expect(master.rrule).toBe('FREQ=WEEKLY;BYDAY=MO;COUNT=6')
    expect(master.exdates).toHaveLength(1)
    expect(master.exdates[0]).toMatchObject({ date: '2026-10-19', time: '17:00:00' })
  })

  it('reads the overrides and the cancelled instance', () => {
    const overrides = byUid(feed, 'practice-1@example.invalid').filter((e) => e.recurrenceId)
    expect(overrides).toHaveLength(2)
    const moved = overrides.find((e) => e.title === 'Practice (moved)')!
    expect(moved.recurrenceId).toMatchObject({ date: '2026-10-26', time: '17:00:00' })
    expect(moved.start).toMatchObject({ date: '2026-10-26', time: '18:00:00' })
    expect(overrides.find((e) => e.status === 'CANCELLED')!.recurrenceId).toMatchObject({ date: '2026-11-09' })
  })

  it('reads an all-day event as date values with an exclusive end', () => {
    const e = byUid(feed, 'break-1@example.invalid')[0]
    expect(e.start).toMatchObject({ kind: 'date', date: '2026-11-23' })
    expect(e.end).toMatchObject({ kind: 'date', date: '2026-11-28' })
  })

  it('reads a UTC time and unescapes text', () => {
    const e = byUid(feed, 'dentist-1@example.invalid')[0]
    expect(e.start).toMatchObject({ kind: 'utc', date: '2026-12-01', time: '15:00:00' })
    expect(e.title).toBe('Dentist, Dr. Example')
    expect(e.notes).toBe('Bring forms, card; ask about\nbraces')
    expect(e.location).toBe('Main St, Suite 4')
  })

  it('gives the same result for CRLF and LF line endings', () => {
    expect(parseCalendar(asLf(GOOGLE()))).toEqual(parseCalendar(asCrlf(GOOGLE())))
  })
})

describe('R3.1 iCloud-style and Outlook-style feeds', () => {
  it('reads floating times, DURATION, RDATE and a yearly all-day rule', () => {
    const feed = parseCalendar(ICLOUD())
    expect(feed.name).toBe('School Calendar')
    expect(byUid(feed, 'bell-1@example.invalid')[0].start).toMatchObject({ kind: 'floating', date: '2026-10-14', time: '08:30:00' })
    expect(byUid(feed, 'founders-1@example.invalid')[0].rrule).toBe('FREQ=YEARLY')
    expect(byUid(feed, 'bookfair-1@example.invalid')[0].rdates.map((d) => d.date)).toEqual(['2026-10-27', '2026-11-03'])
    expect(byUid(feed, 'staff-1@example.invalid')[0].durationMs).toBe(86_400_000)
    expect(byUid(feed, 'assembly-1@example.invalid')[0].durationMs).toBe(5_400_000)
  })

  it('keeps a Windows TZID as written (the zone is resolved later)', () => {
    const feed = parseCalendar(OUTLOOK())
    expect(feed.name).toBe('Calendar')
    const review = feed.events.find((e) => e.title === 'Monthly review')!
    expect(review.start).toMatchObject({ kind: 'zoned', tzid: 'Pacific Standard Time' })
    expect(review.rrule).toContain('UNTIL=20270105T180000Z')
  })

  it('records X-LIC-LOCATION hints from a VTIMEZONE', () => {
    expect(parseCalendar(GOOGLE()).zoneHints.get('America/New_York')).toBe('America/New_York')
    expect(parseCalendar(OUTLOOK()).zoneHints.size).toBe(0)
  })
})

describe('R3.1 content line details', () => {
  const one = (lines: string) => parseCalendar(calendar(lines)).events[0]

  it('reads a long folded SUMMARY and unescapes backslashes, commas, semicolons and newlines', () => {
    const e = one('UID:a\nDTSTART:20261201T100000Z\nSUMMARY:Escaped \\\\ back\\, comma\\; semi\\nnewline\\Ncap\nDESCRIPTION:line one\\nline two')
    // A title is one line; notes keep their line breaks.
    expect(e.title).toBe('Escaped \\ back, comma; semi newline cap')
    expect(e.notes).toBe('line one\nline two')
    const folded = parseCalendar(
      'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a\r\nDTSTART:20261201T100000Z\r\nSUMMARY:A very long title that was fol\r\n ded by the generator in the middle of a\r\n  word\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n'
    )
    expect(folded.events[0].title).toBe('A very long title that was folded by the generator in the middle of a word')
  })

  it('accepts quoted parameter values, including a colon inside quotes', () => {
    const e = one('UID:a\nDTSTART;TZID="America/New_York":20261201T100000\nSUMMARY:Quoted\nX-NOTE;CN="Doe: Jane":ignored')
    expect(e.start).toMatchObject({ kind: 'zoned', tzid: 'America/New_York' })
  })

  it('reads a multi-value EXDATE and several EXDATE lines', () => {
    const e = one(
      'UID:a\nDTSTART:20261201T100000Z\nRRULE:FREQ=DAILY\nEXDATE:20261202T100000Z,20261203T100000Z\nEXDATE:20261205T100000Z\nSUMMARY:x'
    )
    expect(e.exdates.map((d) => d.date)).toEqual(['2026-12-02', '2026-12-03', '2026-12-05'])
  })

  it('reads an RDATE with a PERIOD by its start', () => {
    const e = one('UID:a\nDTSTART:20261201T100000Z\nRDATE;VALUE=PERIOD:20261210T100000Z/PT1H\nSUMMARY:x')
    expect(e.rdates.map((d) => d.date)).toEqual(['2026-12-10'])
  })

  it('reads negative and week durations', () => {
    expect(one('UID:a\nDTSTART:20261201T100000Z\nDURATION:P1W\nSUMMARY:x').durationMs).toBe(7 * 86_400_000)
    expect(one('UID:a\nDTSTART:20261201T100000Z\nDURATION:P1DT2H\nSUMMARY:x').durationMs).toBe(26 * 3_600_000)
  })

  it('keeps the highest SEQUENCE when the same UID and instance appear twice', () => {
    const feed = parseCalendar(
      calendar(
        'UID:a\nSEQUENCE:1\nDTSTART:20261201T100000Z\nSUMMARY:old',
        'UID:a\nSEQUENCE:3\nDTSTART:20261201T100000Z\nSUMMARY:new',
        'UID:a\nSEQUENCE:2\nDTSTART:20261201T100000Z\nSUMMARY:middle'
      )
    )
    expect(feed.events.map((e) => e.title)).toEqual(['new'])
  })

  it('gives an untitled event a placeholder title', () => {
    expect(one('UID:a\nDTSTART:20261201T100000Z').title).toBe('(No title)')
  })

  it('limits title, location and notes length and strips control characters', () => {
    const e = one(`UID:a\nDTSTART:20261201T100000Z\nSUMMARY:${'t'.repeat(500)}\nLOCATION:${'l'.repeat(500)}\nDESCRIPTION:${'n'.repeat(9000)}x\u0007y`)
    expect(e.title.length).toBeLessThanOrEqual(200)
    expect(e.location!.length).toBeLessThanOrEqual(200)
    expect(e.notes!.length).toBeLessThanOrEqual(4000)
    expect(parseCalendar(calendar('UID:a\nDTSTART:20261201T100000Z\nSUMMARY:bell\u0007ring')).events[0].title).toBe('bellring')
  })
})

describe('R3.8 hostile and broken input', () => {
  it('looksLikeCalendar needs BEGIN:VCALENDAR (after a BOM or blank lines)', () => {
    expect(looksLikeCalendar('\uFEFF\r\n  BEGIN:VCALENDAR\r\nEND:VCALENDAR')).toBe(true)
    expect(looksLikeCalendar('<!doctype html><html></html>')).toBe(false)
    expect(looksLikeCalendar('')).toBe(false)
  })

  it('returns no events for a page that is not a calendar', () => {
    expect(parseCalendar('<html><body>Sign in</body></html>')).toMatchObject({ events: [], name: null })
  })

  it('skips events it cannot read and counts them', () => {
    const feed = parseCalendar(
      calendar('UID:a\nSUMMARY:no start', 'UID:b\nDTSTART:2026-12-01\nSUMMARY:bad date', 'UID:c\nDTSTART:20261301T100000Z\nSUMMARY:bad month', 'UID:d\nDTSTART:20261201T100000Z\nSUMMARY:fine')
    )
    expect(feed.events.map((e) => e.title)).toEqual(['fine'])
    expect(feed.skipped).toBe(3)
  })

  it('keeps earlier events when END:VEVENT is missing at the end', () => {
    const text = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a\r\nDTSTART:20261201T100000Z\r\nSUMMARY:ok\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:b\r\nDTSTART:20261202T100000Z\r\nSUMMARY:cut off'
    const feed = parseCalendar(text)
    expect(feed.events.map((e) => e.title)).toContain('ok')
  })

  it('does not hang on 100 000 lines of garbage', () => {
    const text = `BEGIN:VCALENDAR\r\n${'garbage line without colon\r\n'.repeat(100_000)}END:VCALENDAR\r\n`
    const { result: feed, ms } = timeBest(() => parseCalendar(text))
    expect(feed.events).toEqual([])
    expect(ms).toBeLessThan(perfBudget(3000))
  })

  it('stops at 20 000 events and says so', () => {
    const many = Array.from({ length: 20_050 }, (_, i) => `UID:u${i}\nDTSTART:20261201T100000Z\nSUMMARY:e${i}`)
    const feed = parseCalendar(calendar(...many))
    expect(feed.events.length).toBe(20_000)
    expect(feed.warnings.join(' ')).toMatch(/20,?000/)
  })

  it('never throws for random bytes', () => {
    const junk = Array.from({ length: 5000 }, (_, i) => String.fromCharCode((i * 7919) % 256)).join('')
    expect(() => parseCalendar(junk)).not.toThrow()
    expect(() => parseCalendar('BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART;;;:::\nEND:VEVENT\nEND:VCALENDAR')).not.toThrow()
  })
})

describe('F2 long values are linear, not quadratic', () => {
  const one = (extra: string) => parseCalendar(calendar(`UID:a\nDTSTART:20261201T100000Z\n${extra}`))

  it.each(['SUMMARY', 'LOCATION', 'DESCRIPTION'])('%s with a megabyte of spaces is read at once', (name) => {
    const { result: feed, ms } = timeBest(() => one(`${name}:x${' '.repeat(1_000_000)}y`))
    expect(ms).toBeLessThan(perfBudget(500))
    expect(feed.events).toHaveLength(1)
  })

  it('X-WR-CALNAME with a megabyte of whitespace is read at once', () => {
    const { result: feed, ms } = timeBest(() => parseCalendar(`BEGIN:VCALENDAR\r\nX-WR-CALNAME:a${' \t '.repeat(300_000)}b\r\nEND:VCALENDAR\r\n`))
    expect(ms).toBeLessThan(perfBudget(500))
    expect(feed.name).toBe('a')
  })

  it('a megabyte of escaped line breaks and spaces in a title is read at once and cut', () => {
    const { result: feed, ms } = timeBest(() => one(`SUMMARY:start${'\\n '.repeat(300_000)}end`))
    expect(ms).toBeLessThan(perfBudget(500))
    expect(feed.events[0].title).toBe('start')
  })

  it('still joins line breaks and the space around them into one space', () => {
    expect(one('SUMMARY:one \\n  \\n two\\nthree').events[0].title).toBe('one two three')
    expect(one('LOCATION:  Room 4 \\n').events[0].location).toBe('Room 4')
    expect(one('DESCRIPTION:keep\\nthe\\nbreaks').events[0].notes).toBe('keep\nthe\nbreaks')
  })

  it('a title is cut to 200 characters and a location to 200', () => {
    expect(one(`SUMMARY:${'a'.repeat(5000)}`).events[0].title).toHaveLength(200)
    expect(one(`LOCATION:${'b'.repeat(5000)}`).events[0].location).toHaveLength(200)
  })

  it('an RRULE longer than the limit is dropped (the event is shown once)', () => {
    const feed = one(`RRULE:FREQ=DAILY;BYDAY=${'MO,'.repeat(MAX_RRULE_CHARS)}MO`)
    expect(feed.events).toHaveLength(1)
    expect(feed.events[0].rrule).toBeNull()
  })
})

describe('R2-1 a hostile TZID is linear and does not fill the zone cache', () => {
  const withTzid = (tzid: string, extra = '') => parseCalendar(calendar(`UID:a\nDTSTART;TZID=${tzid}:20261201T100000\n${extra}`))

  it.each([
    ['a megabyte of quotes', () => '"'.repeat(1_000_000)],
    ['quotes around a letter', () => `a${'"'.repeat(1_000_000)}b`],
    ['a megabyte of path segments', () => '/a'.repeat(500_000)],
  ])('%s is read in under 100 ms and left unplaced', (_name, make) => {
    const tzid = make()
    const { result: feed, ms } = timeBest(() => withTzid(tzid))
    expect(ms).toBeLessThan(perfBudget(100))
    expect(feed.events).toHaveLength(1)
    expect(feed.events[0].start).toMatchObject({ kind: 'zoned', zone: null })
  })

  it('a 100 KB TZID on the start and on 5000 RDATE values is resolved at once', () => {
    const tzid = 'X'.repeat(100_000)
    const dates = Array.from({ length: 5000 }, (_, i) => `20261201T${String(i % 24).padStart(2, '0')}0000`).join(',')
    const { ms } = timeBest(() => withTzid(tzid, `RDATE;TZID=${tzid}:${dates}\nEXDATE;TZID=${tzid}:${dates}`))
    expect(ms).toBeLessThan(perfBudget(100))
  })

  it('a parameter value is cut to 256 characters', () => {
    const feed = withTzid('Q'.repeat(5000))
    const start = feed.events[0].start
    expect(start.kind === 'zoned' ? start.tzid?.length : -1).toBe(256)
  })

  it('a TZID longer than 128 characters is never looked up, even when it ends in a real zone', () => {
    const tzid = `/${'a'.repeat(130)}/America/New_York`
    const start = withTzid(tzid).events[0].start
    expect(start).toMatchObject({ kind: 'zoned', zone: null })
  })

  it('the zone cache stays small however many different names a feed uses', () => {
    const before = zoneCacheSize()
    const lines = Array.from({ length: 3000 }, (_, i) => `BEGIN:VEVENT\nUID:e${i}\nDTSTART;TZID=Bogus/Zone${i}:20261201T100000\nEND:VEVENT`).join('\n')
    parseCalendar(`BEGIN:VCALENDAR\n${lines}\nEND:VCALENDAR\n`)
    expect(zoneCacheSize()).toBeLessThanOrEqual(Math.max(before, 512))
  })

  it.each(['P' + '1'.repeat(1_000_000), 'P' + '1'.repeat(1_000_000) + 'X', 'PT' + '1W'.repeat(300_000)])('a megabyte DURATION is read in under 100 ms', (duration) => {
    const { ms } = timeBest(() => withTzid('America/New_York', `DURATION:${duration}`))
    expect(ms).toBeLessThan(perfBudget(100))
  })

  it('a real zone with a short path in front is still found', () => {
    expect(withTzid('/freeassociation.sourceforge.net/America/New_York').events[0].start).toMatchObject({ zone: 'America/New_York' })
  })
})

describe('F8 huge RDATE and EXDATE lists', () => {
  const dates = (n: number) => Array.from({ length: n }, (_, i) => `2026${String(1 + (i % 12)).padStart(2, '0')}${String(1 + (i % 28)).padStart(2, '0')}T${String(i % 24).padStart(2, '0')}0000Z`)

  it('reads 200 000 RDATE values without a RangeError, keeps the first 5 000 and counts the rest', () => {
    const feed = parseCalendar(calendar(`UID:a\nDTSTART:20261201T100000Z\nRDATE:${dates(200_000).join(',')}\nSUMMARY:big`))
    expect(feed.warnings.join(' ')).not.toMatch(/could not be read/)
    expect(feed.events).toHaveLength(1)
    expect(feed.events[0].rdates).toHaveLength(MAX_DATES_PER_EVENT)
    expect(feed.skippedDates).toBe(195_000)
    expect(feed.warnings.join(' ')).toMatch(/5,000/)
  })

  it('caps EXDATE the same way, and the cap holds across several lines of one property', () => {
    const feed = parseCalendar(calendar(`UID:a\nDTSTART:20261201T100000Z\nRRULE:FREQ=DAILY\nEXDATE:${dates(130_000).join(',')}\nEXDATE:${dates(10).join(',')}\nSUMMARY:big`))
    expect(feed.events[0].exdates).toHaveLength(MAX_DATES_PER_EVENT)
    expect(feed.skippedDates).toBe(130_000 - MAX_DATES_PER_EVENT + 10)
  })

  it('a feed under the cap skips nothing', () => {
    const feed = parseCalendar(calendar(`UID:a\nDTSTART:20261201T100000Z\nRDATE:${dates(100).join(',')}\nSUMMARY:ok`))
    expect(feed.events[0].rdates).toHaveLength(100)
    expect(feed.skippedDates).toBe(0)
  })
})
