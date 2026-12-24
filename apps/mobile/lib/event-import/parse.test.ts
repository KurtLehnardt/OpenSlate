import { describe, expect, it } from 'vitest'
import { normalizeLine, parseEvents } from './parse'
import { perfBudget, timeBest } from '../testing/perf-budget'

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
    expect(r.candidates[0].warnings[0]).toMatch(/first tuesday on or after today/i)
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

describe('parseEvents: input that was cut off is reported', () => {
  it('says when lines past 600 and lines over 300 characters were left out', () => {
    const many = Array.from({ length: 700 }, () => 'x').join('\n')
    expect(parse(many).notes.join(' ')).toMatch(/first 600 lines/)
    expect(parse(`Mar 3 Picture day\n${'word '.repeat(80)}`).notes.join(' ')).toMatch(/1 line was over 300 characters/)
  })
  it('says when more than 200 events were found', () => {
    const lines = Array.from({ length: 250 }, (_v, i) => `Mar 3 Event number ${i}`).join('\n')
    const r = parse(lines.split('\n').slice(0, 250).join('\n'))
    expect(r.candidates).toHaveLength(200)
    expect(r.notes.join(' ')).toMatch(/first 200 events/)
  })
  it('skips a range of more than 14 days with a time, with a reason', () => {
    const r = parse('Mar 2-20 Swim lessons 4 PM')
    expect(r.candidates).toEqual([])
    expect(r.skipped[0].reason).toMatch(/more than 14 days/)
  })
})

describe('parseEvents: weekday ranges and lists', () => {
  it('leaves the weekend out of a range that starts and ends on a weekday', () => {
    const r = parse('Mar 2-13 Swim lessons 4 PM')
    expect(r.candidates.map((c) => c.date)).toEqual(['03-02', '03-03', '03-04', '03-05', '03-06', '03-09', '03-10', '03-11', '03-12', '03-13'].map((d) => `2026-${d}`))
    expect(r.candidates[0].warnings.join(' ')).toMatch(/Saturday and Sunday/)
  })
  it('keeps up to three title lines under a date and drops a longer list', () => {
    expect(titles('Mar 3\nPicture Day\nBook Fair\nBake Sale')).toEqual(['Picture Day', 'Book Fair', 'Bake Sale'])
    expect(titles('Mar 3\nPicture Day\nBook Fair\nBake Sale\nSpirit Day')).toEqual([])
  })
  it('does not let a blank line keep a date header for a timed line', () => {
    expect(titles('Tuesday, March 3\nGame 7 PM\n\n6 PM Dinner')).toEqual(['Game'])
  })
})

describe('parseEvents: email and print lines', () => {
  it.each([
    'Date: Tue, Mar 3, 2026 at 9:15 AM',
    'On Tue, Mar 3, 2026 at 9:15 AM Dana wrote:',
    'Posted Mar 3, 2026 9:15 AM',
    'Updated Mar 3, 2026 9:15 AM',
    'Printed 3/3/2026 4:00 PM',
    'Order placed Mar 3, 2026 4:00 PM',
  ])('%s is never an event', (line) => {
    expect(parse(`Picture day reminder\n${line}`).candidates).toEqual([])
  })
  it('uses the Subject only for the first date and time line, before the body', () => {
    expect(titles('Subject: Picture day\nTuesday, March 3 at 9:15 AM')).toEqual(['Picture day'])
    // A date with a year and a time right under a Subject is when the mail was sent.
    expect(titles('Subject: Picture day\nTuesday, March 3, 2026 9:15 AM')).toEqual([])
    expect(titles('Subject: Picture day\nHello families\nTuesday, March 3, 2026 9:15 AM')).toEqual([])
  })
})

describe('parseEvents: weekday lines and headers (round 2)', () => {
  const R2 = '2026-12-20'
  const p = (text: string, today = R2) => parseEvents(text, today)
  const rows = (text: string, today = R2) => p(text, today).candidates.map((c) => `${c.title}|${c.date}|${c.startTime ?? 'allday'}`)

  it('a weekday on its own line ends the date above it', () => {
    expect(rows('Monday, January 4\n9 AM Staff meeting\nTuesday\n3 PM Parent call')).toEqual(['Staff meeting|2027-01-04|09:00'])
  })
  it('a bare weekday never becomes the header for the lines under it', () => {
    expect(rows('Sunday\n9:00 AM Worship\n10:30 AM Sunday School\nWednesday\n6:30 PM Choir practice')).toEqual([])
  })
  it('a bare weekday under a dated header is a day of that header', () => {
    expect(rows('Jan 9 Tournament\nSat 9 AM Pool play\nSun 1 PM Finals')).toEqual([
      'Tournament|2027-01-09|allday', 'Pool play|2027-01-09|09:00', 'Finals|2027-01-10|13:00',
    ])
    expect(rows('Troop 42 Winter Campout\nJan 22-24, 2027\nDepart church lot Fri 5 PM\nReturn Sun noon')).toEqual([
      'Depart church lot|2027-01-22|17:00', 'Return|2027-01-24|12:00',
    ])
  })
  it('does not say "Assumed the next sunday" for a weekday it took from today', () => {
    const w = p('Storytime Tues 10:30am').candidates[0].warnings.join(' ')
    expect(w).toMatch(/first tuesday on or after today/i)
    expect(w).not.toMatch(/assumed the next/i)
  })
  it('a title line ends a header that an event line set', () => {
    expect(rows('Thursday, January 7\nBasketball vs Central 6 PM\nUpcoming fundraisers\nCookie dough pickup 3:30 PM')).toEqual([
      'Basketball vs Central|2027-01-07|18:00',
    ])
  })
  it('a date line with no title does not head the lines below it', () => {
    expect(rows('Fri, Jan 8 7 PM\nDoors open 6:30 PM')).toEqual([])
  })
})

describe('parseEvents: blank lines in OCR text (round 2)', () => {
  const FEB = '2026-02-15'
  const rows = (text: string, today = FEB) => parseEvents(text, today).candidates.map((c) => `${c.title}|${c.date}|${c.startTime ?? 'allday'}-${c.endTime ?? ''}`)
  it('one blank line between a date and its time keeps the title above the date', () => {
    expect(rows('COMMUNITY\nSPRING FESTIVAL\n\nSaturday, April 18\n\n11 AM - 3 PM\n\nGames, food trucks and live music')).toEqual(['Spring Festival|2026-04-18|11:00-15:00'])
    expect(rows("Emma's 8th Birthday Party\nSaturday, April 11, 2026\n\n2:00 PM - 4:00 PM\nJump Zone Trampoline Park")).toEqual(["Emma's 8th Birthday Party|2026-04-11|14:00-16:00"])
    expect(rows('Winter Concert\nTuesday, March 10\n\n7:00 PM\nHigh School Auditorium')).toEqual(['Winter Concert|2026-03-10|19:00-'])
    expect(rows("You're Invited!\n\nEmma's 8th Birthday Party\n\nSaturday, April 11, 2026\n2:00 PM - 4:00 PM\n\nJump Zone")).toEqual(["Emma's 8th Birthday Party|2026-04-11|14:00-16:00"])
  })
  it('one blank line after a date header keeps it for timed lines with titles', () => {
    expect(rows('Saturday, March 7\n\n9:00 AM Game vs Rockets\n10:30 AM Game vs Hawks')).toEqual(['Game vs Rockets|2026-03-07|09:00-', 'Game vs Hawks|2026-03-07|10:30-'])
  })
  it('two blank lines, or a page break, end the header', () => {
    expect(rows('Winter Concert\nTuesday, March 10\n\n\n7:00 PM')).toEqual([])
    expect(rows('Saturday, March 7\n\n\n9:00 AM Game vs Rockets')).toEqual([])
  })
  it('a bare time with no title above the date is still left out', () => {
    expect(rows('Appointment reminder\n\nThursday, March 5\n\n9:15 AM\n\nDr. Patel')).toEqual([])
  })
  it('a blank line after a timed line still ends the date', () => {
    expect(rows('Tuesday, March 3\nGame 7 PM\n\n6 PM Dinner')).toEqual(['Game|2026-03-03|19:00-'])
  })
})

describe('parseEvents: pages that are not schedules (round 2)', () => {
  const D = '2026-12-20'
  const none = (text: string) => expect(parseEvents(text, D).candidates).toEqual([])
  it.each([
    ['revised, as of, effective, generated, last updated and page footers', 'Revised 12/1/2026\nAs of 12/18/2026\nEffective 1/1/2027\nGenerated on 12/18/2026 10:42 AM\nLast updated: Dec 18, 2026\nPage 1 of 3    12/18/2026'],
    ['a pharmacy label', 'Filled: 12/18/2026\nDiscard after: 12/18/2027\nRefill by 01/15/27'],
    ['a bill', 'Autopay on 1/4\nBilling period 11/15/26 - 12/14/26'],
    ['a parking ticket', 'City Parking\nEntry 12/18/26 08:02 AM\nExit 12/18/26 05:47 PM\nPaid $12.00'],
    ['a restaurant receipt', 'Olive Garden #1234\n12/18/2026 7:42 PM\nServer: Jen\nTable 12\nGuests: 4\nAMOUNT $86.40\nTip ____\nTotal ____'],
    ['a chat with a read time', 'Hey are we still on for dinner\nFri, Dec 18 at 4:02 PM\nYes!\nRead 4:05 PM'],
    ['a shipping notice', 'Arriving Tuesday, Dec 22\nYour package was shipped'],
    ['a flight itinerary', 'Flight UA 1234\nDepart: Sat, Jan 2, 2027 7:15 AM (DEN)\nArrive: Sat, Jan 2, 2027 10:40 AM (SFO)'],
    ['a quoted reply', 'Subject: Re: Carpool this week\n\nSounds good!\n\nOn Mon, Dec 14, 2026 at 8:02 PM Jenny Park <jenny@example.com> wrote:\n> Can you take the kids Thursday at 3:15 PM?'],
    ['a week heading', 'Lunch - Week of Jan 11\nMon: Chicken tenders'],
    ['an approximate date', 'Follow-up in 2 weeks (around 1/4)'],
    ['scores with no comma', '12/12 Tigers 52 Eagles 48\nFinal: Tigers 3 Rockets 1 (Dec 12)'],
    ['a result line with a score', 'Week 1 Sat 1/9 W 24-10 vs Eagles\nWeek 2 Sat 1/16 L 7-14 @ Falcons'],
    ['a Subject and the time the mail was sent', 'Subject: Picture day\nTuesday, March 3, 2026 9:15 AM'],
  ])('%s gives no event', (_name, text) => none(text))

  it('lists a metadata line with a date under the lines left out, with a reason', () => {
    const r = parseEvents('Revised 12/1/2026\nPage 1 of 3    12/18/2026\nPage break', D)
    expect(r.candidates).toEqual([])
    expect(r.skipped.map((x) => x.line)).toEqual(['Revised 12/1/2026', 'Page 1 of 3 12/18/2026'])
    expect(r.skipped[0].reason).toMatch(/footer/)
  })
  it('does not make an event of a document title with its issue date', () => {
    expect(parseEvents("St. Mark's Parish Bulletin - Sunday, December 20, 2026\nChristmas Day Mass Dec 25 9 AM", D).candidates.map((c) => c.title)).toEqual(['Christmas Day Mass'])
    expect(parseEvents('PTA Meeting Minutes - December 8, 2026\nCall to order 6:32 PM', D).candidates).toEqual([])
  })
  it('skips a browser print header and a mail sender line, and reads the page under them', () => {
    expect(parseEvents('12/18/26, 10:42 AM    Lincoln Elementary - Calendar\nJan 5 School resumes', D).candidates.map((c) => c.title)).toEqual(['School resumes'])
    expect(parseEvents('Sam Lee <sam@example.com>    Mon, Dec 14, 2026 at 8:02 PM\nHi all, the party is Friday Jan 8 at 6 PM.', D).candidates.map((c) => c.title)).toEqual(['The party'])
  })
  it('does not skip a line for words that only look like time zones, a cashier\'s check or a menu word', () => {
    const titles = parseEvents('Jan 7 PT appointment 2:30 PM\nJan 7 CT scan 10 AM\nJan 9 Hike Mt Tabor 9 AM\nJan 9 Field trip to Pacific Science Center 9 AM\nJan 9 Game vs Eastern 6 PM\nJan 14 Zoo trip, pay by cashier\'s check', D).candidates.map((c) => c.title)
    expect(titles).toEqual(['PT appointment', 'CT scan', 'Hike Mt Tabor', 'Field trip to Pacific Science Center', 'Game vs Eastern', "Zoo trip, pay by cashier's check"])
  })
  it('still skips a time with a time zone after it', () => {
    expect(parseEvents('Jan 9 Webinar 6 PM ET\nJan 9 Webinar 6 PM Eastern Time', D).candidates).toEqual([])
  })
  it('reads Date: and Time: lines as the event\'s, and still skips a mail header Date:', () => {
    expect(parseEvents("What: Liam's 6th birthday party\nDate: Saturday, January 16\nTime: 1-3 PM\nWhere: Bounce Town", D).candidates).toMatchObject([
      { title: "Liam's 6th birthday party", date: '2027-01-16', startTime: '13:00', endTime: '15:00', location: 'Bounce Town' },
    ])
    expect(parseEvents('From: Coach Kim\nDate: Monday, December 14, 2026\nSubject: Hi\n\nJan 9 Party', D).candidates.map((c) => c.title)).toEqual(['Party'])
  })
  it('does not call a dated line in a document with "menu" in the middle of a sentence a menu', () => {
    expect(parseEvents('Tuesday, March 3\nPicture Day\nThe March lunch menu is on the website.', '2026-02-15').candidates.map((c) => c.title)).toEqual(['Picture Day'])
  })
  it('skips dated lines with no time under a menu heading, and keeps timed ones', () => {
    expect(parseEvents('Lunch Menu - March\nMar 2 Chicken nuggets\nMar 3 Cheese pizza\nMar 4 Tacos\nMar 5 Spaghetti', '2026-02-15').candidates).toEqual([])
    expect(parseEvents('LUNCH MENU\n3/2 Chicken nuggets, green beans\n3/3 Cheese pizza\nMar 5 Parent lunch 11:30 AM', '2026-02-15').candidates.map((c) => c.title)).toEqual(['Parent lunch'])
  })
  it('keeps birthdays without a menu heading', () => {
    expect(parseEvents('March Birthdays\n3/4 Liam\n3/9 Ava', '2026-02-15').candidates.map((c) => c.title)).toEqual(['Liam', 'Ava'])
  })
})

describe('parseEvents: years, moved events, OCR (round 2)', () => {
  const D = '2026-12-20'
  const rows = (text: string, today = D) => parseEvents(text, today).candidates.map((c) => `${c.title}|${c.date}${c.endDate ? '..' + c.endDate : ''}|${c.startTime ?? 'allday'}`)
  it('takes a year only from a short heading', () => {
    expect(rows('Founded in May 2025\nJan 5 School resumes')).toEqual(['School resumes|2027-01-05|allday'])
    expect(rows('Jan 5 School resumes\nRevised March 2025\n\nFeb 12 Dance 7 PM')).toEqual(['School resumes|2027-01-05|allday', 'Dance|2027-02-12|19:00'])
    expect(rows('January 2027 Newsletter\nJan 5 School resumes')).toEqual(['School resumes|2027-01-05|allday'])
  })
  it('does not trust a heading that puts a date months in the past', () => {
    expect(rows('June 2026\nJan 5 School resumes')).toEqual(['School resumes|2027-01-05|allday'])
    expect(rows('Lincoln Elementary Calendar - August 2026\nMar 15-19 Spring break', '2026-08-20')).toEqual(['Spring break|2027-03-15..2027-03-19|allday'])
  })
  it('keeps only the new date of a moved event, with a warning', () => {
    const r = parseEvents('Game vs. Lincoln moved from Jan 8 to Jan 9, 6 PM\nPractice changed from 1/12 to 1/13 at 4 PM', D)
    expect(r.candidates.map((c) => `${c.title}|${c.date}|${c.startTime}`)).toEqual(['Game vs. Lincoln|2027-01-09|18:00', 'Practice|2027-01-13|16:00'])
    expect(r.candidates[0].warnings.join(' ')).toMatch(/moved/)
  })
  it('leaves out a line that has a letter where a digit should be', () => {
    expect(rows('Mar 1O Picture Day\nDec 2l Holiday party\nJan 1S Ski trip\nJan 8 Concert 7:OO PM', '2026-02-15')).toEqual([])
  })
  it('reads a break across New Year that is still running', () => {
    expect(rows('Dec 21 - Jan 4 Winter break\nDec 28 Party', '2027-01-02')).toEqual(['Winter break|2026-12-21..2027-01-04|allday', 'Party|2026-12-28|allday'])
  })
  it('leaves out lines with several times and keeps an age range out of the score check', () => {
    expect(rows('Dec 24 Christmas Eve Candlelight Service 5 & 11 PM\nDec 24 Christmas Eve services at 4, 6 and 11 PM')).toEqual([])
    expect(rows('Lego club Jan 9 2-3:30 PM, ages 6-10')).toEqual(['Lego club|2027-01-09|14:00'])
  })
  it('cleans titles: no space before a comma, no leading "To"', () => {
    expect(rows('Jan 22 Science Fair 6:00-8:00 PM, Cafeteria')).toEqual(['Science Fair, Cafeteria|2027-01-22|18:00'])
    expect(rows('Mar 3 to 7 pm Book fair', '2026-02-15')).toEqual(['Book fair|2026-03-03|19:00'])
  })
  it('lists a "closed" line as not an event, and a school closing as one', () => {
    expect(rows('Holiday hours: closed Dec 24-25')).toEqual([])
    expect(rows('Inclement weather: school closed Jan 7')).toEqual(['School closed|2027-01-07|allday'])
  })
  it('reads 50,000 blank lines in well under a second', () => {
    const text = '\n'.repeat(50_000) + 'Mar 3 Party'
    const { result: r, ms } = timeBest(() => parseEvents(text, '2026-02-15'))
    expect(ms).toBeLessThan(perfBudget(200))
    expect(r.candidates).toEqual([])
    const spaced = ' \n'.repeat(25_000)
    expect(timeBest(() => parseEvents(spaced, '2026-02-15')).ms).toBeLessThan(perfBudget(200))
  })
})
