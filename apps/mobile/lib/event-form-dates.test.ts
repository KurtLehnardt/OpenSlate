/** The event form's start and end rules (#488). Run under any TZ: every value is a wall-clock string. */
import { describe, expect, it } from 'vitest'
import {
  addDays,
  initialWhen,
  pickAllDay,
  pickDuration,
  pickEndDate,
  pickEndTime,
  pickStartDate,
  pickStartTime,
  type EventWhen,
} from './event-form-dates'

/** A form opened on an event written as 'YYYY-MM-DD HH:MM', whose stored times are those. */
function open(start: string, end: string, allDay = false): EventWhen {
  const [startDate, startTime] = start.split(' ')
  const [endDate, endTime] = end.split(' ')
  return initialWhen({ startDate, startTime, endDate, endTime, allDay }, { startTime, endTime })
}
const span = (w: EventWhen) => [`${w.startDate} ${w.startTime}`, `${w.endDate} ${w.endTime}`]

describe('calendar days', () => {
  it.each([
    ['2026-12-31', 1, '2027-01-01'],
    ['2027-01-01', -1, '2026-12-31'],
    ['2027-02-28', 1, '2027-03-01'],
    ['2028-02-28', 1, '2028-02-29'],
    // The clock changes of 2026 and 2027 in the United States and in New Zealand.
    ['2026-03-07', 2, '2026-03-09'],
    ['2026-10-31', 2, '2026-11-02'],
    ['2026-04-04', 2, '2026-04-06'],
    ['2026-09-26', 2, '2026-09-28'],
  ])('%s moved by %i is %s', (from, days, to) => {
    expect(addDays(from, days)).toBe(to)
  })
})

describe('the start date moves the end date by as many days', () => {
  it.each([
    ['back a day', '2026-12-10 09:00', '2026-12-10 10:00', '2026-12-09', '2026-12-09 10:00'],
    ['past the old end', '2026-12-10 09:00', '2026-12-10 10:00', '2026-12-15', '2026-12-15 10:00'],
    ['overnight, into a new year', '2026-12-10 22:00', '2026-12-11 06:00', '2026-12-31', '2027-01-01 06:00'],
    ['three days, back over a clock change', '2026-11-05 17:00', '2026-11-07 10:30', '2026-10-31', '2026-11-02 10:30'],
    ['three days, forward over a clock change', '2027-03-10 17:00', '2027-03-12 10:30', '2027-03-13', '2027-03-15 10:30'],
    ['back over the end of February', '2027-03-02 09:00', '2027-03-03 09:00', '2027-02-27', '2027-02-28 09:00'],
  ])('%s', (_name, start, end, date, after) => {
    expect(span(pickStartDate(open(start, end), date))).toEqual([`${date} ${start.slice(11)}`, after])
  })

  it('keeps an all-day event as many days long', () => {
    const w = pickStartDate(open('2026-12-10 00:00', '2026-12-11 00:00', true), '2026-12-09')
    expect(span(w)).toEqual(['2026-12-09 00:00', '2026-12-10 00:00'])
  })

  it('keeps the span of an end the person picked, each time the start moves', () => {
    let w = pickStartDate(open('2026-12-10 09:00', '2026-12-10 10:00'), '2026-12-11')
    w = pickEndDate(w, '2026-12-14')
    expect(w.endDate).toBe('2026-12-14')
    w = pickStartDate(w, '2026-12-08')
    expect([w.startDate, w.endDate]).toEqual(['2026-12-08', '2026-12-11'])
  })

  it('leaves a midnight end to be moved with All Day after the start moved while All Day', () => {
    let w = pickAllDay(open('2026-12-10 23:10', '2026-12-11 00:10'), true, false)
    w = pickStartDate(w, '2026-12-09')
    expect(w.endDate).toBe('2026-12-09')
    w = pickAllDay(w, false, false)
    expect(span(w)).toEqual(['2026-12-09 23:10', '2026-12-10 00:10'])
  })
})

describe('an end time after the start brings an end back from the next day when only midnight put it there', () => {
  const overnight = () => open('2026-12-10 22:00', '2026-12-11 06:00')

  it('an overnight event', () => {
    expect(span(pickEndTime(overnight(), '23:00'))).toEqual(['2026-12-10 22:00', '2026-12-10 23:00'])
  })

  it('an end time equal to the start time leaves an overnight event on the next day', () => {
    const w = pickEndTime(open('2026-12-10 22:00', '2026-12-11 06:00'), '22:00')
    expect(span(w)).toEqual(['2026-12-10 22:00', '2026-12-11 22:00'])
  })

  it('an end time equal to the start time rolls a same-day event over, and a later one brings it back', () => {
    const w = pickEndTime(open('2026-12-10 09:00', '2026-12-10 10:00'), '09:00')
    expect(span(w)).toEqual(['2026-12-10 09:00', '2026-12-11 09:00'])
    expect(pickEndTime(w, '10:00').endDate).toBe('2026-12-10')
  })

  it('an event of exactly 24 hours, whose end time is the start time', () => {
    expect(pickEndTime(open('2026-12-10 09:00', '2026-12-11 09:00'), '10:00').endDate).toBe('2026-12-10')
  })

  it('not at or before the start time, and again once the time is after it', () => {
    const early = pickEndTime(overnight(), '05:00')
    expect(early.endDate).toBe('2026-12-11')
    expect(pickEndTime(early, '23:00').endDate).toBe('2026-12-10')
  })

  it('an end the form rolled after the start date moved', () => {
    const w = pickEndTime(pickStartDate(overnight(), '2026-12-20'), '23:00')
    expect(span(w)).toEqual(['2026-12-20 22:00', '2026-12-20 23:00'])
  })

  it.each([
    ['stored over 24 hours', open('2026-12-10 09:00', '2026-12-11 10:00')],
    ['stored over several days', open('2026-12-10 22:00', '2026-12-12 06:00')],
    ['an all-day event of two days, All Day switched off', pickAllDay(open('2026-12-10 00:00', '2026-12-11 00:00', true), false, true)],
    ['picked by hand', pickEndDate(overnight(), '2026-12-11')],
    ['picked by hand, then the start date moved', pickStartDate(pickEndDate(overnight(), '2026-12-11'), '2026-12-20')],
    [
      'stored over 24 hours by less than rounding shows',
      initialWhen(
        { startDate: '2026-12-10', startTime: '10:00', endDate: '2026-12-11', endTime: '10:00', allDay: false },
        { startTime: '10:00', endTime: '10:02' }
      ),
    ],
  ])('an end %s stays, through a morning end time and back', (_name, w) => {
    const later = pickEndTime(pickEndTime(w, '00:00'), '23:30')
    expect(later.endDate).toBe(w.endDate)
  })

  /** 10:00 to 10:02 the next day, which the form shows as 10:00 to 10:00. */
  const justOverADay = () =>
    initialWhen(
      { startDate: '2026-12-10', startTime: '10:00', endDate: '2026-12-11', endTime: '10:00', allDay: false },
      { startTime: '10:00', endTime: '10:02' }
    )

  it.each([
    ['a duration chip', () => pickDuration(justOverADay(), 23 * 60)],
    ['an end date picked on the start day, then an earlier end time', () => pickEndTime(pickEndDate(justOverADay(), '2026-12-10'), '09:00')],
  ])('forgets that the event opened over 24 hours long after %s', (_name, set) => {
    const w = set()
    expect(w.endDate).toBe('2026-12-11')
    expect(pickEndTime(w, '23:00').endDate).toBe('2026-12-10')
  })

  it('does bring it back once a duration chip has set the end over midnight', () => {
    const long = pickDuration(pickEndDate(overnight(), '2026-12-11'), 180)
    expect(span(long)).toEqual(['2026-12-10 22:00', '2026-12-11 01:00'])
    expect(pickEndTime(long, '23:00').endDate).toBe('2026-12-10')
  })
})

describe('the start time', () => {
  it('keeps the length of an overnight event and brings the end back', () => {
    const w = pickStartTime(open('2026-12-10 22:00', '2026-12-11 06:00'), '09:00')
    expect(span(w)).toEqual(['2026-12-10 09:00', '2026-12-10 17:00'])
  })

  it('leaves an end on a later day on it', () => {
    const w = pickStartTime(pickEndDate(open('2026-12-10 09:00', '2026-12-10 10:00'), '2026-12-12'), '23:30')
    expect(span(w)).toEqual(['2026-12-10 23:30', '2026-12-12 10:00'])
  })
})

/** The four ways #485's review found the form moving an end date it should not have. */
describe('the end dates #485 got wrong', () => {
  it('an imported all-day event given a start time lasts an hour', () => {
    const w = pickStartTime(pickAllDay(open('2026-12-18 00:00', '2026-12-18 00:00', true), false, false), '14:00')
    expect(span(w)).toEqual(['2026-12-18 14:00', '2026-12-18 15:00'])
  })

  it('an imported two-day event keeps its second day through All Day off and on', () => {
    let w = open('2026-12-18 00:00', '2026-12-19 00:00', true)
    w = pickAllDay(pickAllDay(w, false, false), true, false)
    expect(w.endDate).toBe('2026-12-19')
  })

  it('a chosen next-day end stays while the end time is corrected', () => {
    let w = pickStartTime(open('2026-12-10 09:00', '2026-12-10 10:00'), '15:00')
    w = pickEndTime(pickEndDate(w, '2026-12-11'), '11:00')
    w = pickEndTime(w, '17:00')
    expect(span(w)).toEqual(['2026-12-10 15:00', '2026-12-11 17:00'])
  })

  it('a chosen next-day end stays while the start time is corrected', () => {
    let w = pickEndTime(pickEndDate(open('2026-12-10 09:00', '2026-12-10 10:00'), '2026-12-11'), '11:00')
    w = pickStartTime(pickStartTime(w, '21:00'), '09:00')
    expect(span(w)).toEqual(['2026-12-10 09:00', '2026-12-11 11:00'])
  })
})
