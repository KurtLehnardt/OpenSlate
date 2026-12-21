import { describe, expect, it } from 'vitest'
import { addDays, findDates, nextWeekday, resolveDate, weekdayOf, weekdayWithin, type YearContext } from './dates'

const NONE: YearContext = { yearHint: null, schoolYear: null }
const TODAY = '2026-02-15'

function one(text: string, today = TODAY, ctx: YearContext = NONE) {
  const found = findDates(text)
  expect(found, text).toHaveLength(1)
  return resolveDate(found[0], today, ctx)
}

describe('findDates', () => {
  it.each([
    ['March 3', '2026-03-03'],
    ['Mar 3', '2026-03-03'],
    ['Mar. 3rd', '2026-03-03'],
    ['Tuesday, March 3', '2026-03-03'],
    ['Tue 3/3', '2026-03-03'],
    ['3/3', '2026-03-03'],
    ['3/3/26', '2026-03-03'],
    ['3/3/2026', '2026-03-03'],
    ['March 3, 2026', '2026-03-03'],
    ['2026-03-03', '2026-03-03'],
    ['SEPT 8', '2026-09-08'],
  ])('reads %s', (text, expected) => {
    const r = one(text)
    expect(r).toMatchObject({ ok: true, start: expected })
  })

  it.each([
    ['Mar 3-7', '2026-03-03', '2026-03-07'],
    ['Mar 3 - 7', '2026-03-03', '2026-03-07'],
    ['March 30 - April 3', '2026-03-30', '2026-04-03'],
    ['3/9-3/13', '2026-03-09', '2026-03-13'],
    ['March 3-7, 2027', '2027-03-03', '2027-03-07'],
  ])('reads the range %s', (text, start, end) => {
    expect(one(text)).toMatchObject({ ok: true, start, end })
  })

  it('does not take a time after a dash for the end of a range', () => {
    const r = one('Mar 3 - 4:30 PM')
    expect(r).toMatchObject({ ok: true, start: '2026-03-03', end: null })
    expect(one('Mar 3 - 5 PM')).toMatchObject({ ok: true, end: null })
  })

  it.each(['1/2 cup of sugar', '3/4 tsp salt', 'Score was 13/45', 'pay $3/4', 'page 14', 'Mar 2026', '555-0142', 'in 2026-2027'])(
    'finds no date in %s',
    (text) => {
      expect(findDates(text).filter((d) => !d.weekdayOnly)).toEqual([])
    }
  )

  it('finds a bare weekday but not Mon-Fri or a plural', () => {
    expect(findDates('Tuesday 4pm')).toHaveLength(1)
    expect(findDates('Mon-Fri')).toHaveLength(0)
    expect(findDates('Tuesdays')).toHaveLength(0)
  })

  it('finds two dates in one line', () => {
    expect(findDates('Mon, Mar 9 and Tue, Mar 10')).toHaveLength(2)
  })
})

describe('resolveDate', () => {
  it('uses the next occurrence when no year is shown', () => {
    expect(one('Jan 12', '2026-12-20')).toMatchObject({ start: '2027-01-12', warnings: ['Year assumed: 2027'] })
    expect(one('Mar 3', '2026-03-03')).toMatchObject({ start: '2026-03-03' })
  })

  it('uses the year the page shows', () => {
    expect(one('Mar 3', '2026-12-20', { yearHint: 2027, schoolYear: null })).toMatchObject({ start: '2027-03-03' })
  })

  it('splits a school year at July', () => {
    const ctx: YearContext = { yearHint: null, schoolYear: [2025, 2026] }
    expect(one('Sep 8', TODAY, ctx)).toMatchObject({ start: '2025-09-08' })
    expect(one('Jan 12', TODAY, ctx)).toMatchObject({ start: '2026-01-12' })
  })

  it('rejects a weekday that does not match', () => {
    expect(one('Thursday, March 3')).toMatchObject({ ok: false })
    expect(one('Tuesday, March 3')).toMatchObject({ ok: true })
    expect(one('Tuesday, March 3, 2026')).toMatchObject({ ok: true })
    expect(one('Thursday, March 3, 2026')).toMatchObject({ ok: false })
  })

  it('rejects dates that do not exist', () => {
    expect(one('Feb 30')).toMatchObject({ ok: false })
    expect(one('2/29/2027')).toMatchObject({ ok: false })
    expect(one('2/29/2028')).toMatchObject({ ok: true })
  })

  it('rejects a range that runs backwards or is too long', () => {
    expect(one('Mar 7 - 3, 2026')).toMatchObject({ ok: false })
    expect(one('Mar 7 - 3')).toMatchObject({ ok: false }) // would roll to next March: a year long
    expect(one('Jan 1 - Mar 30, 2026')).toMatchObject({ ok: false })
  })

  it('takes a bare weekday as the next one', () => {
    expect(one('Tuesday')).toMatchObject({ ok: true, start: '2026-02-17' })
    expect(one('Sunday')).toMatchObject({ ok: true, start: '2026-02-15' })
  })
})

describe('calendar helpers', () => {
  it('adds days across months and years', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
  })
  it('knows weekdays', () => {
    expect(weekdayOf(2026, 3, 3)).toBe(2)
    expect(nextWeekday('2026-02-15', 1)).toBe('2026-02-16')
  })
})

describe('resolveDate: the year a heading and today imply', () => {
  const DEC = '2026-12-20'
  const hint = (yearHint: number, monthHint: number): YearContext => ({ yearHint, schoolYear: null, monthHint })

  it('puts January after a December heading in the next year, and says the year was assumed', () => {
    expect(one('Jan 5', DEC, hint(2026, 12))).toMatchObject({ ok: true, start: '2027-01-05', warnings: ['Year assumed: 2027'] })
  })
  it('puts December after a January heading in the last year', () => {
    expect(one('Dec 22', DEC, hint(2027, 1))).toMatchObject({ ok: true, start: '2026-12-22' })
  })
  it('keeps a month far from the heading in the heading year, and still warns', () => {
    expect(one('Mar 3', DEC, hint(2026, 12))).toMatchObject({ ok: true, start: '2027-03-03', warnings: ['Year assumed: 2027'] })
    expect(one('Mar 3', '2026-02-15', hint(2026, 2))).toMatchObject({ ok: true, start: '2026-03-03', warnings: ['Year assumed: 2026'] })
  })
  it('checks a written weekday against the corrected year', () => {
    expect(one('Tuesday, January 5', DEC, hint(2026, 12))).toMatchObject({ ok: true, start: '2027-01-05' })
  })
  it('keeps a date that passed in the last 60 days as a past date, and moves an older one to next year', () => {
    expect(one('Dec 18', DEC)).toMatchObject({ ok: true, start: '2026-12-18', warnings: ['This date has already passed'] })
    expect(one('Oct 1', DEC)).toMatchObject({ ok: true, start: '2027-10-01', warnings: ['Year assumed: 2027'] })
  })
  it('judges a range by its end', () => {
    expect(one('Dec 18 - Jan 2', DEC)).toMatchObject({ ok: true, start: '2026-12-18', end: '2027-01-02', warnings: [] })
  })
  it('refuses years more than two away from today', () => {
    expect(one('3/3/99', TODAY)).toEqual({ ok: false, reason: 'the year looks wrong' })
    expect(one('Mar 3, 2031', TODAY)).toEqual({ ok: false, reason: 'the year looks wrong' })
  })
})

describe('findDates: 3/9-13', () => {
  it('reads a slash range with a bare end day', () => {
    const [d] = findDates('3/9-13 Book fair')
    expect(d).toMatchObject({ month: 3, day: 9, endMonth: 3, endDay: 13, isRange: true })
  })
  it('does not take a time after the dash as an end day', () => {
    expect(findDates('3/9 - 7 PM Book fair')[0].isRange).toBe(false)
  })
})

describe('resolveDate: recent past across New Year', () => {
  const JAN = '2027-01-02'
  const one = (text: string, today: string) => resolveDate(findDates(text)[0], today, { yearHint: null, schoolYear: null })
  it('reads a winter break that is still running as last December to this January', () => {
    expect(one('Dec 21 - Jan 4', JAN)).toMatchObject({ ok: true, start: '2026-12-21', end: '2027-01-04' })
  })
  it('reads a December date from the last 60 days as last year, with a warning', () => {
    expect(one('Dec 28', JAN)).toMatchObject({ ok: true, start: '2026-12-28', warnings: ['This date has already passed'] })
  })
  it('still reads the next break in December as this year', () => {
    expect(one('Dec 28 - Jan 3', '2026-02-15')).toMatchObject({ ok: true, start: '2025-12-28', end: '2026-01-03' })
    expect(one('Dec 28 - Jan 3', '2026-12-20')).toMatchObject({ ok: true, start: '2026-12-28', end: '2027-01-03' })
  })
})

describe('resolveDate: a year hint that puts a date in the past', () => {
  const ctx = (y: number, mo: number): YearContext => ({ yearHint: y, schoolYear: null, monthHint: mo })
  const at = (text: string, today: string, c: YearContext) => resolveDate(findDates(text)[0], today, c) as { start: string; warnings: string[] }
  it('warns when the hinted date passed in the last 60 days', () => {
    const r = at('Nov 10', '2026-12-20', ctx(2026, 11))
    expect(r.start).toBe('2026-11-10')
    expect(r.warnings).toContain('This date has already passed')
  })
  it('reads the date as if there were no heading when the hint puts it more than 60 days back', () => {
    const r = at('Jan 5', '2026-12-20', ctx(2026, 6))
    expect(r.start).toBe('2027-01-05')
    expect(r.warnings).toEqual(['Year assumed: 2027'])
  })
  it('reads a school year that began in August: spring dates are next year', () => {
    expect(at('Mar 15-19', '2026-08-20', ctx(2026, 8)).start).toBe('2027-03-15')
  })
})

describe('findDates: OCR letters beside digits', () => {
  it.each(['Mar 1O Picture Day', 'Dec 2l Holiday party', 'Jan 1S Ski trip', '1/1O Picture Day'])('%s is not a date', (text) => {
    expect(findDates(text)).toEqual([])
  })
  it('still reads an ordinal', () => {
    expect(findDates('Mar 3rd Picture Day')).toHaveLength(1)
  })
})

describe('weekdayWithin', () => {
  it('finds the weekday in the header days or the six after', () => {
    expect(weekdayWithin('2027-01-22', '2027-01-24', 5)).toBe('2027-01-22')
    expect(weekdayWithin('2027-01-22', '2027-01-24', 0)).toBe('2027-01-24')
    expect(weekdayWithin('2027-01-22', '2027-01-24', 3)).toBe('2027-01-27')
  })
})
