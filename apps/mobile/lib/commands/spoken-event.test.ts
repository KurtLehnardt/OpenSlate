/** From what was said to a title, a day and a time (docs/specs/smart-home.md 5.3). */
import { describe, expect, it } from 'vitest'
import { perfBudget } from '../testing/perf-budget'
import { readSpokenEvent } from './spoken-event'

/** Tuesday, 29 December 2026, 10:00 in the household. */
const TUESDAY = { today: '2026-12-29', minute: 600 }
const at = (day: string, start: string, end: string, endDay = day) => ({ start: `${day}T${start}:00`, end: `${endDay}T${end}:00`, allDay: false })
const allDay = (first: string, last = first) => ({ start: `${first}T00:00:00`, end: `${last}T23:59:59`, allDay: true })
const read = (text: string, said = TUESDAY) => {
  const r = readSpokenEvent(text, said)
  return r.ok ? [r.event.title, { start: r.event.start, end: r.event.end, allDay: r.event.allDay }] : [r.what, r.title]
}

const TODAY = '2026-12-29'
const TOMORROW = '2026-12-30'
const FRIDAY = '2027-01-01'

describe('the examples of the issue', () => {
  it.each([
    ['Dentist tomorrow at three', 'Dentist', at(TOMORROW, '15:00', '16:00')],
    ['soccer on Friday from four to five', 'Soccer', at(FRIDAY, '16:00', '17:00')],
    ["Grandma's birthday on May 3", "Grandma's birthday", allDay('2027-05-03')],
  ])('%s', (text, title, when) => {
    expect(read(text)).toEqual([title, when])
  })
})

describe('the day', () => {
  it.each([
    ['Dentist today', allDay(TODAY)],
    ['Dentist the day after tomorrow', allDay('2026-12-31')],
    ['Dentist yesterday', allDay('2026-12-28')],
    ['Dentist in two days', allDay('2026-12-31')],
    ['Dentist in a week', allDay('2027-01-05')],
    ['Dentist in 3 weeks', allDay('2027-01-19')],
    ['Dentist a week from tomorrow', allDay('2027-01-06')],
    ['Dentist a week from Friday', allDay('2027-01-08')],
    ['Dentist this Friday', allDay(FRIDAY)],
    ['Dentist next Friday', allDay('2027-01-08')],
    ['Dentist Friday next week', allDay('2027-01-08')],
    ['Dentist next week on Friday', allDay('2027-01-08')],
    // Today is a Tuesday: the first one that is not over.
    ['Dentist on Tuesday', allDay(TODAY)],
    ['Dentist on May third', allDay('2027-05-03')],
    ['Dentist on the third of May', allDay('2027-05-03')],
    ['Dentist on the 3rd of May', allDay('2027-05-03')],
    ['Dentist on May twenty-first', allDay('2027-05-21')],
    ['Dentist on May twenty first', allDay('2027-05-21')],
    ['Dentist on Monday, May 3', allDay('2027-05-03')],
    ['Dentist on 5/3', allDay('2027-05-03')],
    ['Dentist on the 15th', allDay('2027-01-15')],
    ['Dentist on the fifteenth', allDay('2027-01-15')],
    ['Dentist on the 31st', allDay('2026-12-31')],
    // Without a year it is the next one. Only the weekday can tell that the last one is meant.
    ['Dentist on December 20', allDay('2027-12-20')],
    ['Dentist on December 29', allDay(TODAY)],
    ['Dentist on Sunday, December 20', allDay('2026-12-20')],
    ['Dentist on December 20, 2026', allDay('2026-12-20')],
  ])('%s', (text, when) => {
    expect(read(text)).toEqual(['Dentist', when])
  })

  it('a day of the month that this month and the next do not have', () => {
    expect(read('Dentist on the 31st', { today: '2027-02-10', minute: 0 })).toEqual(['Dentist', allDay('2027-03-31')])
  })

  it('the weekday of today: today while the time is ahead, else in a week', () => {
    expect(read('Soccer on Tuesday at four')).toEqual(['Soccer', at(TODAY, '16:00', '17:00')])
    expect(read('Soccer on Tuesday at 9 AM')).toEqual(['Soccer', at('2027-01-05', '09:00', '10:00')])
  })

  it('several days', () => {
    expect(read('Camp from July 6 to July 10')).toEqual(['Camp', allDay('2027-07-06', '2027-07-10')])
    expect(read('Camp July 6 to 10')).toEqual(['Camp', allDay('2027-07-06', '2027-07-10')])
    expect(read('Visit from Friday to Sunday')).toEqual(['Visit', allDay(FRIDAY, '2027-01-03')])
    expect(read('Visit from Friday through Monday')).toEqual(['Visit', allDay(FRIDAY, '2027-01-04')])
    expect(read('Camp on Friday for three days')).toEqual(['Camp', allDay(FRIDAY, '2027-01-03')])
  })

  it('a word that only looks like a day stays in the title', () => {
    expect(read('Sunday school on May 2 at nine')).toEqual(['Sunday school', at('2027-05-02', '09:00', '10:00')])
    expect(read('Taco Tuesday on January 5')).toEqual(['Taco Tuesday', allDay('2027-01-05')])
    expect(read('Walk in the sun tomorrow')).toEqual(['Walk in the sun', allDay(TOMORROW)])
    expect(read('Visit March of Dimes tomorrow')).toEqual(['Visit March of Dimes', allDay(TOMORROW)])
  })
})

describe('the time', () => {
  it.each([
    ['at 3', '15:00'],
    ['at 3 PM', '15:00'],
    ['at 3 p.m.', '15:00'],
    ['at three pm', '15:00'],
    ['at 3:15', '15:15'],
    ["at three o'clock", '15:00'],
    ['at 3 o’clock', '15:00'],
    ['at three fifteen', '15:15'],
    ['at three forty-five', '15:45'],
    ['at half past three', '15:30'],
    ['at quarter past three', '15:15'],
    ['at a quarter to three', '14:45'],
    ['at quarter to one', '12:45'],
    ['at ten to three', '14:50'],
    ['at twenty past three', '15:20'],
    ['around three', '15:00'],
    ['at 15:30', '15:30'],
    ['at 15', '15:00'],
    ['at noon', '12:00'],
    ['at twelve', '12:00'],
    ['at three in the morning', '03:00'],
    ['at eight in the evening', '20:00'],
    ['at 9 at night', '21:00'],
    ['at five at night', '17:00'],
    ['3 PM', '15:00'],
    ['3:30', '15:30'],
    [', three', '15:00'],
  ])('tomorrow %s', (words, start) => {
    const [title, when] = read(`Dentist tomorrow ${words}`)
    expect([title, (when as { start: string }).start]).toEqual(['Dentist', `${TOMORROW}T${start}:00`])
  })

  it.each([
    ['Dentist at three tomorrow', 'Dentist'],
    ['Tomorrow at three dentist', 'Dentist'],
    ['tomorrow at three, dentist', 'Dentist'],
    ['At three tomorrow, dentist with Sam', 'Dentist with Sam'],
    ['3 PM dentist tomorrow', 'Dentist'],
    ['Add dentist tomorrow at three to my calendar', 'Dentist'],
    ['Schedule a dentist appointment tomorrow at three', 'A dentist appointment'],
  ])('the order does not matter: %s', (text, title) => {
    expect(read(text)).toEqual([title, at(TOMORROW, '15:00', '16:00')])
  })
})

describe('morning or afternoon, when it was not said', () => {
  it.each([
    ['one', '13:00'], ['two', '14:00'], ['three', '15:00'], ['four', '16:00'], ['five', '17:00'], ['six', '18:00'],
    ['seven', '07:00'], ['eight', '08:00'], ['nine', '09:00'], ['ten', '10:00'], ['eleven', '11:00'], ['twelve', '12:00'],
  ])('at %s is %s', (hour, start) => {
    expect((read(`Dentist tomorrow at ${hour}`)[1] as { start: string }).start).toBe(`${TOMORROW}T${start}:00`)
  })

  it.each([
    ['Dinner with friends tomorrow at seven', '19:00'],
    ['Supper tomorrow at 7:30', '19:30'],
    ['Movie night tomorrow at eight', '20:00'],
    ['Breakfast with Sam tomorrow at six', '06:00'],
    ['Brunch tomorrow at one', '13:00'],
    ['Choir tomorrow evening at seven', '19:00'],
    ['Choir tomorrow night at eight', '20:00'],
    ['Choir tomorrow at seven in the evening', '19:00'],
    ['Run tomorrow morning at six', '06:00'],
    // What was said counts more than a word of the title.
    ['Dinner for the dog tomorrow at 7 AM', '07:00'],
    ['Dinner prep tomorrow morning at eight', '08:00'],
  ])('%s', (text, start) => {
    expect((read(text)[1] as { start: string }).start).toBe(`${TOMORROW}T${start}:00`)
  })

  it('today, the half of the day that is still ahead', () => {
    const afternoon = { today: TODAY, minute: 15 * 60 }
    expect(read('Call Sam today at nine', afternoon)).toEqual(['Call Sam', at(TODAY, '21:00', '22:00')])
    expect(read('Call Sam at nine', afternoon)).toEqual(['Call Sam', at(TODAY, '21:00', '22:00')])
    expect(read('Call Sam tonight at nine')).toEqual(['Call Sam', at(TODAY, '21:00', '22:00')])
    // Neither is: the usual one, and the answer says that it is over.
    expect(read('Call Sam today at one', { today: TODAY, minute: 20 * 60 })).toEqual(['Call Sam', at(TODAY, '13:00', '14:00')])
    // Said with it, it is not changed.
    expect(read('Call Sam today at 9 AM', afternoon)).toEqual(['Call Sam', at(TODAY, '09:00', '10:00')])
  })
})

describe('until when', () => {
  it.each([
    ['from four to five', '16:00', '17:00'],
    ['from 4 to 5:30', '16:00', '17:30'],
    ['from four until six', '16:00', '18:00'],
    ['four to five', '16:00', '17:00'],
    ['between four and five', '16:00', '17:00'],
    ['from eleven to one', '11:00', '13:00'],
    ['from nine to five', '09:00', '17:00'],
    ['from 10 to 11 PM', '22:00', '23:00'],
    ['from 11 to 1 PM', '11:00', '13:00'],
    ['from 3 PM to 5', '15:00', '17:00'],
    ['from 9 AM to noon', '09:00', '12:00'],
    ['from six to eight in the evening', '18:00', '20:00'],
    ['at four for two hours', '16:00', '18:00'],
    ['at four for an hour and a half', '16:00', '17:30'],
    ['at four for one and a half hours', '16:00', '17:30'],
    ['at four for half an hour', '16:00', '16:30'],
    ['at four for 45 minutes', '16:00', '16:45'],
    ['at four for thirty minutes', '16:00', '16:30'],
  ])('Friday %s', (words, start, end) => {
    expect(read(`Soccer Friday ${words}`)).toEqual(['Soccer', at(FRIDAY, start, end)])
  })

  it('over midnight', () => {
    expect(read('Party tomorrow from 10 PM to 1 AM')).toEqual(['Party', at(TOMORROW, '22:00', '01:00', '2026-12-31')])
    expect(read('Party tomorrow from 8 PM to midnight')).toEqual(['Party', at(TOMORROW, '20:00', '00:00', '2026-12-31')])
    expect(read('Party tomorrow at 11:30 PM')).toEqual(['Party', at(TOMORROW, '23:30', '00:30', '2026-12-31')])
  })
})

describe('nothing is invented', () => {
  it('a day without a time is the whole day', () => {
    expect(read('Dentist tomorrow')).toEqual(['Dentist', allDay(TOMORROW)])
    expect(read('Breakfast with Sam on Friday')).toEqual(['Breakfast with Sam', allDay(FRIDAY)])
  })

  it('a part of the day without a time is a question', () => {
    expect(read('Party tomorrow evening')).toEqual(['time', 'Party'])
    expect(read('Party tonight')).toEqual(['time', 'Party'])
    expect(read('Party tomorrow in the afternoon')).toEqual(['time', 'Party'])
  })

  it('a time without a day is today while it is ahead, else a question', () => {
    expect(read('Dentist at three')).toEqual(['Dentist', at(TODAY, '15:00', '16:00')])
    expect(read('Dentist at three', { today: TODAY, minute: 17 * 60 })).toEqual(['day', 'Dentist'])
    expect(read('Dentist at 9 AM')).toEqual(['day', 'Dentist'])
  })

  it.each(['Dentist', 'Dentist next week', 'Dentist next month'])('no day: %s', (text) => {
    expect(read(text)[0]).toBe('day')
  })

  it.each(['tomorrow at three', 'on Friday', 'Add tomorrow at three to my calendar'])('no title: %s', (text) => {
    expect(read(text)).toEqual(['title', ''])
  })

  it.each([
    'Dentist tomorrow or Friday',
    'Dentist tomorrow at three and five thirty',
    'Dentist on February 30',
    'Dentist on Sunday, May 3',
    'Dentist tomorrow at 3:75',
    'Dentist tomorrow at 25:00',
    'Homework tomorrow by 5 PM',
    'Camp from July 6 to July 10 at nine',
    'Camp from July 6 to September 20',
    'Camp from 2027-07-10 to 2027-07-06',
    'Camp from 2027-01-01 to 2027-03-01',
    // Which end of the night it is cannot be known. "Tomorrow night at one" can.
    'Dentist tomorrow at one at night',
    'Dentist tomorrow at 12 at night',
  ])('not clear: %s', (text) => {
    expect(read(text)[0]).toBe('again')
  })

  it.each(['Soccer every Friday at four', 'Soccer every week on Friday', 'Soccer on Fridays at four', 'Pills every day at nine', 'Trash every other Tuesday', 'Choir each Monday'])(
    'one event is not made of a repeating one: %s',
    (text) => {
      expect(read(text)[0]).toBe('repeats')
    }
  )

  it('an answer to the question is added with a comma', () => {
    expect(read('Dentist, tomorrow at three')).toEqual(['Dentist', at(TOMORROW, '15:00', '16:00')])
    expect(read('Party tomorrow evening, seven')).toEqual(['Party', at(TOMORROW, '19:00', '20:00')])
    expect(read('Party tomorrow evening, at seven')).toEqual(['Party', at(TOMORROW, '19:00', '20:00')])
    expect(read('tomorrow at three, dentist')).toEqual(['Dentist', at(TOMORROW, '15:00', '16:00')])
  })
})

describe('numbers that are no time', () => {
  it.each([
    ['Lunch at 12 Oak Street tomorrow', 'Lunch at 12 Oak Street'],
    ['Three kings party tomorrow', 'Three kings party'],
    ['Pick up 4 tickets tomorrow', 'Pick up 4 tickets'],
    ['Meeting about two projects tomorrow', 'Meeting about two projects'],
  ])('%s', (text, title) => {
    expect(read(text)).toEqual([title, allDay(TOMORROW)])
  })
})

it('never throws, and is quick with odd text', () => {
  const odd = ['', ' ', ',', '¦', 'at', 'at at at', 'to to', '3', 'from to', 'at 99', '2026-13-45', 'tomorrow '.repeat(60), 'at three '.repeat(60), '9'.repeat(500), 'a '.repeat(250), 'to '.repeat(160), 'from four to '.repeat(38)]
  const began = performance.now()
  for (const text of odd) expect(() => readSpokenEvent(text, TUESDAY)).not.toThrow()
  expect(performance.now() - began).toBeLessThan(perfBudget(1000))
})
