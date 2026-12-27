import { afterEach, describe, expect, it } from 'vitest'
import { formatDateForInput } from '@skylite/shared'
import { dayKeyDate, parseDayParam } from './calendar-day-link'

describe('parseDayParam: the day a /calendar?day= value names', () => {
  it.each(['2027-05-13', '2026-01-01', '2026-12-31', '2028-02-29', '2027-03-14', '2027-11-07', '1900-01-01', '2999-12-31'])('%s is a day', (value) => {
    expect(parseDayParam(value)).toBe(value)
  })

  it.each([
    ['empty', ''],
    ['a word', 'today'],
    ['not zero padded', '2027-5-13'],
    ['with a time', '2027-05-13T10:00'],
    ['with spaces', ' 2027-05-13'],
    ['with a line break after it', '2027-05-13\n'],
    ['month 13', '2027-13-01'],
    ['month 0', '2027-00-10'],
    ['day 0', '2027-05-00'],
    ['April 31', '2027-04-31'],
    ['February 29 of a common year', '2027-02-29'],
    ['slashes', '2027/05/13'],
    ['year 0', '0000-01-01'],
    ['before 1900', '1899-12-31'],
    ['after 2999', '3000-01-01'],
    ['other digits', '２０２７-05-13'],
    ['given twice', ['2027-05-13', '2027-05-14']],
    ['a list of one', ['2027-05-13']],
    ['nothing', undefined],
    ['null', null],
    ['a number', 20270513],
  ])('%s is no day', (_name, value) => {
    expect(parseDayParam(value)).toBeNull()
  })
})

describe('dayKeyDate: the day as the calendar holds it (a Date with that day in its local fields)', () => {
  const zone = process.env.TZ
  afterEach(() => {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  })

  // Havana and Santiago change their clocks at midnight, so that day has no 00:00.
  it.each(['UTC', 'America/New_York', 'America/Havana', 'America/Santiago', 'Pacific/Auckland', 'Pacific/Kiritimati', 'Pacific/Pago_Pago'])(
    'keeps the day in the device zone %s, through both clock changes',
    (tz) => {
      process.env.TZ = tz
      for (const key of ['2027-03-14', '2027-11-07', '2027-04-04', '2027-09-05', '2026-12-31', '2028-02-29']) {
        expect(formatDateForInput(dayKeyDate(key))).toBe(key)
      }
    }
  )
})
