import { describe, expect, it } from 'vitest'
import { EXTERNAL_DETAIL_NOTE, describeExternalWhen, formatLongDate } from './detail'

const hhmm12 = (v: string) => {
  const [h, m] = v.split(':').map(Number)
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

describe('R5 read-only detail wording', () => {
  it('names the weekday and month', () => {
    expect(formatLongDate('2026-12-01T08:00:00')).toBe('Tuesday, December 1, 2026')
  })

  it('a timed event shows its range in the time format the setting gives', () => {
    expect(describeExternalWhen({ start_time: '2026-12-01T15:00:00', end_time: '2026-12-01T16:30:00', all_day: false }, hhmm12)).toEqual({
      date: 'Tuesday, December 1, 2026',
      time: '3:00 PM - 4:30 PM',
    })
    expect(describeExternalWhen({ start_time: '2026-12-01T15:00:00', end_time: '2026-12-01T16:30:00', all_day: false }, (v) => v).time).toBe('15:00 - 16:30')
  })

  it('an event with no length shows only its start', () => {
    expect(describeExternalWhen({ start_time: '2026-12-01T15:00:00', end_time: '2026-12-01T15:00:00', all_day: false }, (v) => v).time).toBe('15:00')
  })

  it('an all-day event says so, and a multi-day one names both days', () => {
    expect(describeExternalWhen({ start_time: '2026-11-23T00:00:00', end_time: '2026-11-27T23:59:59', all_day: true }, (v) => v)).toEqual({
      date: 'Monday, November 23, 2026 to Friday, November 27, 2026',
      time: 'All day',
    })
  })

  it('an event that ends at midnight names the day it is on, as the calendar shows it', () => {
    expect(describeExternalWhen({ start_time: '2026-12-01T23:00:00', end_time: '2026-12-02T00:00:00' }, hhmm12)).toEqual({
      date: 'Tuesday, December 1, 2026',
      time: '11:00 PM - 12:00 AM',
    })
    expect(describeExternalWhen({ start_time: '2026-12-01T23:00:00', end_time: '2026-12-02T00:30:00' }, hhmm12).date).toBe('Tuesday, December 1, 2026 to Wednesday, December 2, 2026')
  })

  it('says it cannot be edited', () => {
    expect(EXTERNAL_DETAIL_NOTE).toMatch(/cannot be edited/)
  })
})
