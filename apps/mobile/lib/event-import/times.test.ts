import { describe, expect, it } from 'vitest'
import { readTimes } from './times'

const ok = (text: string) => {
  const r = readTimes(text)
  expect(r.status, text).toBe('ok')
  return r.status === 'ok' ? [r.start, r.end] : []
}

describe('readTimes', () => {
  it.each([
    ['4:30 PM', '16:30', null],
    ['4:30pm', '16:30', null],
    ['4 p.m.', '16:00', null],
    ['12 AM', '00:00', null],
    ['12:15 PM', '12:15', null],
    ['9 a.m.', '09:00', null],
    ['noon', '12:00', null],
    ['16:30', '16:30', null],
    ['09:15', '09:15', null],
    ['00:30', '00:30', null],
  ])('reads %s', (text, start, end) => {
    expect(ok(text)).toEqual([start, end])
  })

  it.each([
    ['4:30-5:30 PM', '16:30', '17:30'],
    ['4-5pm', '16:00', '17:00'],
    ['4:30 PM - 5:30 PM', '16:30', '17:30'],
    ['11 AM - 1 PM', '11:00', '13:00'],
    ['11-1 PM', '11:00', '13:00'],
    ['9-5 PM', '09:00', '17:00'],
    ['3:00 to 7:00 PM', '15:00', '19:00'],
    ['9am-noon', '09:00', '12:00'],
    ['16:00-17:30', '16:00', '17:30'],
    ['9:00-17:00', '09:00', '17:00'],
  ])('reads the range %s', (text, start, end) => {
    expect(ok(text)).toEqual([start, end])
  })

  it('drops an end that is not after the start', () => {
    expect(ok('11 PM - 1 AM')).toEqual(['23:00', null])
  })

  it.each(['6:30', '10:30', '12:00', '9:00-8:30', 'Board meeting 6:30'])('does not guess %s', (text) => {
    expect(readTimes(text).status).toBe('ambiguous')
  })

  it.each(['Room 4', 'Grades 3-5', 'Call 911', '10 minutes', '4th grade', 'pages 3-5', '1/2 cup'])('finds no time in %s', (text) => {
    expect(readTimes(text).status).toBe('none')
  })

  it.each(['13 PM', '0 AM', '25:00', '9:75 AM'])('rejects the impossible time %s', (text) => {
    expect(readTimes(text).status).toBe('invalid')
  })

  it.each(['Return by 3 PM', 'before 5pm', 'until 9 PM', 'no later than 4:00 PM'])('calls %s a deadline', (text) => {
    expect(readTimes(text).status).toBe('deadline')
  })

  it('does not mistake "from 3 until 5 PM" for a deadline', () => {
    expect(ok('from 3 until 5 PM')).toEqual(['15:00', '17:00'])
  })

  it('refuses a line with two separate times', () => {
    expect(readTimes('Game 9 AM, check-in 8:30 AM').status).toBe('several')
  })

  it('reports where the time was', () => {
    const r = readTimes('Math night 6:00 PM - 7:30 PM here')
    expect(r.status === 'ok' && r.spans).toEqual([{ index: 11, length: 17 }])
  })
})
