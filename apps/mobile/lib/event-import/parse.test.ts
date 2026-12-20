import { describe, expect, it } from 'vitest'
import { normalizeLine, parseEvents } from './parse'

const TODAY = '2026-02-15'
const parse = (text: string, today = TODAY) => parseEvents(text, today)
const titles = (text: string, today = TODAY) => parse(text, today).candidates.map((c) => c.title)

describe('parseEvents: never invents', () => {
  it.each([
    '',
    '   \n\n  ',
    'Hello world',
    'Total 24.50\nVisa 4421',
    'Call 555-0142 or email office@school.example',
    'See https://school.example/calendar/2026-03-03 for details',
    'Grades 3-5 meet in Room 4',
    '1/2 cup sugar, 3/4 cup flour, bake 30 minutes',
    'Every Tuesday at 4:30 PM soccer practice',
    'Tuesdays and Thursdays 5:30-6:30 PM',
    'Open Mon-Fri 9am-5pm',
    'Return by 3 PM',
    'RSVP by March 3',
    'Registration due Mar 5',
    'Thursday, March 3 at 5:00 PM Science fair',
    'Feb 30 Picture Day',
    'Practice 6:30',
  ])('finds nothing in %j', (text) => {
    expect(parse(text).candidates).toEqual([])
  })

  it('skips a date written in a sentence with no time', () => {
    expect(titles('Report cards will be sent home with students on the last day of the term, March 27')).toEqual([])
  })

  it('does not attach loose lines to a date after a blank line', () => {
    const text = 'Tuesday, March 3\n\nHave a great week everyone\nBring a jacket'
    expect(titles(text)).toEqual([])
  })

  it('does not turn a line after an inline-dated event into another all-day event', () => {
    expect(titles('Mar 27 Report cards go home\nHave a great weekend')).toEqual(['Report cards go home'])
  })

  it('does not turn a line after a timed event into an all-day event', () => {
    expect(titles('Tuesday, March 3\nPTA meeting 6:30 PM\nBring a snack')).toEqual(['PTA meeting'])
  })

  it('never throws on hostile input', () => {
    const nasty = ['\u0000'.repeat(50), 'a'.repeat(100000), '3/3/3/3/3/3', 'Mar 99 99:99 AM', ':::---', '(((', '\\'.repeat(200)]
    for (const s of nasty) expect(() => parse(s)).not.toThrow()
  })

  it('reads only the first 600 lines', () => {
    const lines = Array.from({ length: 700 }, (_v, i) => `Mar 3 Event number ${i}`).join('\n')
    expect(parse(lines).candidates).toHaveLength(200)
  })
})

describe('parseEvents: reads', () => {
  it('joins a title line and a time line under a header', () => {
    const r = parse('Wednesday, March 4\nSoccer practice\n4:30 PM')
    expect(r.candidates).toMatchObject([{ title: 'Soccer practice', date: '2026-03-04', startTime: '16:30', allDay: false }])
  })

  it('uses a title above a date-and-time line', () => {
    expect(parse('Spring Concert\nTuesday, March 3 at 4:30 PM').candidates).toMatchObject([
      { title: 'Spring Concert', date: '2026-03-03', startTime: '16:30' },
    ])
  })

  it('uses the Subject line when the date line has no title', () => {
    expect(parse('Subject: Open house\n\nTuesday, March 3 at 6 PM').candidates).toMatchObject([{ title: 'Open house', startTime: '18:00' }])
  })

  it('reads What: and Where: lines', () => {
    const r = parse('What: Book club\nWhen: Tuesday, March 3 at 7:00 PM\nWhere: Central Library')
    expect(r.candidates).toMatchObject([{ title: 'Book club', date: '2026-03-03', startTime: '19:00', location: 'Central Library' }])
  })

  it('carries a header date to following time lines', () => {
    const r = parse('Thursday, March 5\n8:00 AM Doors open\n9:00 AM Assembly')
    expect(r.candidates.map((c) => [c.title, c.date, c.startTime])).toEqual([
      ['Doors open', '2026-03-05', '08:00'],
      ['Assembly', '2026-03-05', '09:00'],
    ])
  })

  it('a new header replaces the old date', () => {
    const r = parse('Tuesday, March 3\n8:00 AM Doors open\nWednesday, March 4\n9:00 AM Assembly')
    expect(r.candidates.map((c) => c.date)).toEqual(['2026-03-03', '2026-03-04'])
  })

  it('a recurring line clears the header so later lines get no date', () => {
    const r = parse('Tuesday, March 3\nEvery Friday\n8:00 AM Doors open')
    expect(r.candidates).toEqual([])
  })

  it('expands a date range with times to one event a day', () => {
    const r = parse('Art Camp\nMarch 9-11, 2026\n9 AM - noon')
    expect(r.candidates.map((c) => [c.date, c.startTime, c.endTime])).toEqual([
      ['2026-03-09', '09:00', '12:00'],
      ['2026-03-10', '09:00', '12:00'],
      ['2026-03-11', '09:00', '12:00'],
    ])
  })

  it('makes a long range with a time into nothing rather than many events', () => {
    expect(parse('Camp\nMarch 2-30, 2026\n9 AM - noon').candidates).toEqual([])
  })

  it('warns when the year rolls over', () => {
    const r = parse('Winter concert\nTuesday, January 12 at 7:00 PM', '2026-12-20')
    expect(r.candidates[0].warnings).toContain('Year assumed: 2027')
  })

  it('warns when a bare weekday is the next one', () => {
    const r = parse('Soccer practice Tuesday 4:30 PM')
    expect(r.candidates[0]).toMatchObject({ date: '2026-02-17' })
    expect(r.candidates[0].warnings[0]).toMatch(/next tuesday/i)
  })

  it('lists the same event once', () => {
    expect(parse('Mar 3 Picture Day\nMar 3 Picture Day').candidates).toHaveLength(1)
  })

  it('explains what it skipped', () => {
    const r = parse('Soccer 3/7 6:30\nReturn by 3 PM')
    expect(r.skipped.map((s) => s.reason)).toEqual(['the time could be morning or evening', 'a deadline, not an event'])
  })

  it('uses a year heading and a school year', () => {
    expect(parse('MARCH 2027\nMar 3 Picture Day').candidates[0].date).toBe('2027-03-03')
    const school = parse('2025-2026 School Calendar\nSep 8 First day\nJan 12 Classes resume').candidates.map((c) => c.date)
    expect(school).toEqual(['2025-09-08', '2026-01-12'])
  })
})

describe('normalizeLine', () => {
  it('makes dashes, quotes, spaces and bullets plain', () => {
    expect(normalizeLine('•  Mar 3 – Emma’s   party')).toBe("Mar 3 - Emma's party")
  })
})
