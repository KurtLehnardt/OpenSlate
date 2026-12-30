/** Days and times as they are said. */
import { describe, expect, it } from 'vitest'
import { spokenDay, spokenTime, spokenWhen } from './spoken-time'

it.each([
  ['15:00', '3 PM', '15:00'],
  ['15:30', '3:30 PM', '15:30'],
  ['09:00', '9 AM', '09:00'],
  ['12:00', 'noon', '12:00'],
  ['12:30', '12:30 PM', '12:30'],
  ['00:00', 'midnight', '00:00'],
  ['00:30', '12:30 AM', '00:30'],
  ['22:00', '10 PM', '22:00'],
])('%s', (value, twelve, twentyFour) => {
  expect([spokenTime(value, '12h'), spokenTime(value, '24h')]).toEqual([twelve, twentyFour])
})

it.each([
  ['2026-12-28', 'yesterday, Monday, December 28'],
  ['2026-12-29', 'today, Tuesday, December 29'],
  ['2026-12-30', 'tomorrow, Wednesday, December 30'],
  ['2026-12-31', 'Thursday, December 31'],
  ['2027-01-01', 'Friday, January 1, 2027'],
])('%s', (day, said) => {
  expect(spokenDay(day, '2026-12-29')).toBe(said)
})

describe('when an event is', () => {
  const when = (start: string, end: string | null, allDay = false) => spokenWhen(start, end, allDay, '2026-07-01', '12h')
  it.each<[string, string | null, string]>([
    ['2026-07-03T15:00:00', null, 'Friday, July 3, at 3 PM'],
    ['2026-07-03T00:00:00', null, 'Friday, July 3, at midnight, when the day begins'],
    ['2026-07-03T11:30:00', '2026-07-03T13:00:00', 'Friday, July 3, from 11:30 AM to 1 PM'],
    ['2026-07-03T20:00:00', '2026-07-04T00:00:00', 'Friday, July 3, from 8 PM to midnight'],
    ['2026-07-03T18:00:00', '2026-07-04T10:00:00', 'Friday, July 3, from 6 PM to 10 AM'],
    ['2026-07-03T18:00:00', '2026-07-04T10:01:00', 'Friday, July 3, from 6 PM to Saturday, July 4, 10:01 AM'],
    ['2026-07-03T15:00:00', '2026-07-04T14:00:00', 'Friday, July 3, from 3 PM to Saturday, July 4, 2 PM'],
    ['2026-07-03T15:00:00', '2026-07-04T15:00:00', 'Friday, July 3, from 3 PM to Saturday, July 4, 3 PM'],
    ['2026-07-03T20:00:00', '2026-07-05T21:00:00', 'Friday, July 3, from 8 PM to Sunday, July 5, 9 PM'],
  ])('%s to %s', (start, end, said) => {
    expect(when(start, end)).toBe(said)
  })

  it('more than a night is said with its day, also when it ends earlier in the day', () => {
    expect(when('2026-07-03T20:00:00', '2026-07-05T09:00:00')).toBe('Friday, July 3, from 8 PM to Sunday, July 5, 9 AM')
  })

  it('whole days', () => {
    expect(when('2026-07-03T00:00:00', '2026-07-03T23:59:59', true)).toBe('Friday, July 3, all day')
    expect(when('2026-07-03T00:00:00', '2026-07-05T23:59:59', true)).toBe('from Friday, July 3, to Sunday, July 5, all day')
  })
})
