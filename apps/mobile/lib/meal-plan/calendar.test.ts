import { describe, expect, it } from 'vitest'
import { parseWallClock, toWallClock } from '../wallclock'
import {
  DEFAULT_MEAL_TIMES,
  MEAL_EVENT_MINUTES,
  MEAL_SLOTS,
  isMealSlot,
  mealCalendarEvent,
  mealCalendarEvents,
  mealEventTimes,
  mealEventTitle,
  mealSlotTime,
  type MealSlot,
} from './calendar'

const settingsWith = (meal_times: unknown) => ({ meal_plan: { meal_times } })
const WALL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00$/

describe('constants', () => {
  it('has the four slots, the documented defaults and 45 minutes', () => {
    expect(MEAL_SLOTS).toEqual(['breakfast', 'lunch', 'dinner', 'snack'])
    expect(DEFAULT_MEAL_TIMES).toEqual({ breakfast: '08:00', lunch: '12:00', dinner: '18:00', snack: '15:00' })
    expect(MEAL_EVENT_MINUTES).toBe(45)
  })
  it('isMealSlot', () => {
    expect(MEAL_SLOTS.every(isMealSlot)).toBe(true)
    expect([isMealSlot('brunch'), isMealSlot(''), isMealSlot(null), isMealSlot(undefined), isMealSlot(3)]).toEqual([false, false, false, false, false])
  })
})

describe('mealSlotTime', () => {
  it('reads each slot from settings.meal_plan.meal_times', () => {
    const s = settingsWith({ breakfast: '07:30', lunch: '13:15', dinner: '19:00', snack: '16:45' })
    expect(MEAL_SLOTS.map((slot) => mealSlotTime(s, slot))).toEqual(['07:30', '13:15', '19:00', '16:45'])
  })

  it.each([
    ['undefined settings', undefined],
    ['null settings', null],
    ['settings that is a string that is not JSON', 'x'],
    ['settings that is an array', []],
    ['empty settings', {}],
    ['meal_plan without meal_times', { meal_plan: { slots: ['dinner'] } }],
    ['meal_plan that is not an object', { meal_plan: 'on' }],
    ['meal_times that is not an object', settingsWith('noon')],
    ['meal_times that is an array', settingsWith(['18:00'])],
    ['meal_times that is null', settingsWith(null)],
    ['a missing slot', settingsWith({ lunch: '11:00' })],
    ['a 12-hour time', settingsWith({ dinner: '6pm' })],
    ['an out-of-range hour', settingsWith({ dinner: '25:00' })],
    ['an out-of-range minute', settingsWith({ dinner: '18:60' })],
    ['a time with seconds', settingsWith({ dinner: '18:00:00' })],
    ['a time with no leading zero', settingsWith({ dinner: '6:00' })],
    ['a time that is not text', settingsWith({ dinner: 18 })],
    ['an empty time', settingsWith({ dinner: '' })],
    ['an inherited property name', settingsWith(Object.create({ dinner: '19:00' }))],
  ])('falls back to the default for %s', (_name, settings) => {
    expect(mealSlotTime(settings, 'dinner')).toBe('18:00')
  })

  it('reads settings given as JSON text, as the raw column holds it', () => {
    const text = JSON.stringify(settingsWith({ dinner: '19:30', snack: '16:00' }))
    expect(mealSlotTime(text, 'dinner')).toBe('19:30')
    expect(mealSlotTime(text, 'snack')).toBe('16:00')
    expect(mealSlotTime(text, 'lunch')).toBe('12:00')
    expect(mealCalendarEvent({ date: '2026-12-09', meal_type: 'dinner', title: 'X' }, text).start_time).toBe('2026-12-09T19:30:00')
  })

  it.each(['', 'not json', '"dinner"', '[]', '5', 'null', '{"meal_plan":'])('JSON text %j gives the defaults', (text) => {
    expect(mealSlotTime(text, 'dinner')).toBe('18:00')
  })

  it('falls back per slot, keeping the valid ones', () => {
    const s = settingsWith({ dinner: 'bad', lunch: '11:30' })
    expect(mealSlotTime(s, 'lunch')).toBe('11:30')
    expect(mealSlotTime(s, 'dinner')).toBe('18:00')
  })

  it('accepts the edges 00:00 and 23:59', () => {
    expect(mealSlotTime(settingsWith({ snack: '00:00' }), 'snack')).toBe('00:00')
    expect(mealSlotTime(settingsWith({ snack: '23:59' }), 'snack')).toBe('23:59')
  })
})

describe('mealEventTimes', () => {
  it.each([
    ['a normal dinner', '2026-12-09', '18:00', '2026-12-09T18:00:00', '2026-12-09T18:45:00'],
    ['crossing the hour', '2026-12-09', '08:30', '2026-12-09T08:30:00', '2026-12-09T09:15:00'],
    ['midnight start', '2026-12-09', '00:00', '2026-12-09T00:00:00', '2026-12-09T00:45:00'],
    ['ending exactly at midnight', '2026-12-09', '23:15', '2026-12-09T23:15:00', '2026-12-10T00:00:00'],
    ['crossing midnight', '2026-12-09', '23:30', '2026-12-09T23:30:00', '2026-12-10T00:15:00'],
    ['last minute of the day', '2026-12-09', '23:59', '2026-12-09T23:59:00', '2026-12-10T00:44:00'],
    ['crossing a month end', '2026-11-30', '23:30', '2026-11-30T23:30:00', '2026-12-01T00:15:00'],
    ['crossing a year end', '2026-12-31', '23:30', '2026-12-31T23:30:00', '2027-01-01T00:15:00'],
    ['Feb 28 in a common year', '2027-02-28', '23:45', '2027-02-28T23:45:00', '2027-03-01T00:30:00'],
    ['Feb 28 in a leap year', '2028-02-28', '23:45', '2028-02-28T23:45:00', '2028-02-29T00:30:00'],
    ['Feb 29 in a leap year', '2028-02-29', '23:45', '2028-02-29T23:45:00', '2028-03-01T00:30:00'],
  ])('%s', (_name, date, time, start, end) => {
    expect(mealEventTimes(date, time)).toEqual({ start, end })
  })

  it.each([
    ['not a date', 'tomorrow', '18:00'],
    ['an impossible date', '2027-02-29', '18:00'],
    ['month 13', '2026-13-01', '18:00'],
    ['a date with a time', '2026-12-09T18:00:00', '18:00'],
    ['an empty date', '', '18:00'],
    ['a bad time', '2026-12-09', '6pm'],
    ['an out-of-range time', '2026-12-09', '24:00'],
    ['a time with seconds', '2026-12-09', '18:00:00'],
  ])('throws on %s', (_name, date, time) => {
    expect(() => mealEventTimes(date, time)).toThrow(/mealEventTimes|wall-clock/)
  })

  it('every output passes the wall-clock check, for every minute of a day', () => {
    for (let h = 0; h < 24; h++) {
      for (let m = 0; m < 60; m++) {
        const t = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
        const { start, end } = mealEventTimes('2026-12-31', t)
        expect(start).toMatch(WALL)
        expect(end).toMatch(WALL)
        expect(end > start).toBe(true)
      }
    }
  })
})

describe('mealEventTitle', () => {
  it.each([
    ['the meal title', { title: 'Pasta', meal_type: 'dinner' }, 'Pasta'],
    ['trims it', { title: '  Pasta  ', meal_type: 'dinner' }, 'Pasta'],
    ['keeps inner text as written', { title: 'Mac & Cheese (kids)', meal_type: 'lunch' }, 'Mac & Cheese (kids)'],
    ['an empty title becomes the slot', { title: '', meal_type: 'dinner' }, 'Dinner'],
    ['a blank title becomes the slot', { title: '   ', meal_type: 'breakfast' }, 'Breakfast'],
    ['a blank title and unknown slot', { title: ' ', meal_type: 'brunch' }, 'Meal'],
  ])('%s', (_name, meal, expected) => {
    expect(mealEventTitle(meal)).toBe(expected)
  })
})

describe('mealCalendarEvent', () => {
  it('uses the default time of each slot when settings have none', () => {
    const got = MEAL_SLOTS.map((meal_type) => mealCalendarEvent({ date: '2026-12-09', meal_type, title: 'X' }, undefined))
    expect(got.map((e) => [e.start_time, e.end_time])).toEqual([
      ['2026-12-09T08:00:00', '2026-12-09T08:45:00'],
      ['2026-12-09T12:00:00', '2026-12-09T12:45:00'],
      ['2026-12-09T18:00:00', '2026-12-09T18:45:00'],
      ['2026-12-09T15:00:00', '2026-12-09T15:45:00'],
    ])
  })

  it('uses the household slot times', () => {
    const s = settingsWith({ breakfast: '07:30', lunch: '13:15', dinner: '19:00', snack: '16:45' })
    const at = (meal_type: MealSlot) => mealCalendarEvent({ date: '2026-12-09', meal_type, title: 'X' }, s)
    expect(at('breakfast')).toEqual({ title: 'X', start_time: '2026-12-09T07:30:00', end_time: '2026-12-09T08:15:00' })
    expect(at('lunch').start_time).toBe('2026-12-09T13:15:00')
    expect(at('dinner').end_time).toBe('2026-12-09T19:45:00')
    expect(at('snack').end_time).toBe('2026-12-09T17:30:00')
  })

  it('a late snack crosses midnight onto the next date', () => {
    const e = mealCalendarEvent({ date: '2026-12-31', meal_type: 'snack', title: 'Cocoa' }, settingsWith({ snack: '23:30' }))
    expect(e).toEqual({ title: 'Cocoa', start_time: '2026-12-31T23:30:00', end_time: '2027-01-01T00:15:00' })
  })

  it('does not change the meal or the settings', () => {
    const meal = Object.freeze({ date: '2026-12-09', meal_type: 'dinner', title: 'Pasta' })
    const s = Object.freeze({ meal_plan: Object.freeze({ meal_times: Object.freeze({ dinner: '19:00' }) }) })
    expect(() => mealCalendarEvent(meal, s)).not.toThrow()
  })

  it('throws on an unknown slot or a bad date', () => {
    expect(() => mealCalendarEvent({ date: '2026-12-09', meal_type: 'brunch', title: 'X' })).toThrow(/meal_type/)
    expect(() => mealCalendarEvent({ date: '2026-02-30', meal_type: 'dinner', title: 'X' })).toThrow(/wall-clock/)
  })

  it('maps many meals in order and throws as a whole on a bad one', () => {
    const meals = [
      { date: '2026-12-09', meal_type: 'dinner', title: 'A' },
      { date: '2026-12-10', meal_type: 'lunch', title: 'B' },
    ]
    expect(mealCalendarEvents(meals).map((e) => e.title)).toEqual(['A', 'B'])
    expect(mealCalendarEvents([])).toEqual([])
    expect(() => mealCalendarEvents([...meals, { date: 'x', meal_type: 'dinner', title: 'C' }])).toThrow()
  })
})

describe('daylight saving and zones (wall-clock minutes)', () => {
  const CASES: Array<[string, string]> = [
    ['America/New_York', '2026-03-08'], // spring forward
    ['America/New_York', '2026-11-01'], // fall back
    ['Europe/London', '2026-03-29'],
    ['Pacific/Auckland', '2026-09-27'], // spring forward
    ['Pacific/Auckland', '2027-04-04'], // fall back
    ['Australia/Lord_Howe', '2026-10-04'], // 30-minute shift
    ['Pacific/Apia', '2026-12-30'],
  ]

  it.each(CASES)('%s on %s: the stored times are the slot time and +45 wall-clock minutes for every slot', (zone, date) => {
    for (const slot of MEAL_SLOTS) {
      const e = mealCalendarEvent({ date, meal_type: slot, title: 'X' })
      expect(e.start_time).toBe(`${date}T${DEFAULT_MEAL_TIMES[slot]}:00`)
      const [h, m] = DEFAULT_MEAL_TIMES[slot].split(':').map(Number)
      const endMin = h * 60 + m + 45
      expect(e.end_time).toBe(`${date}T${String(Math.floor(endMin / 60)).padStart(2, '0')}:${String(endMin % 60).padStart(2, '0')}:00`)
      // Read back in the household zone it is the same wall clock.
      expect(toWallClock(parseWallClock(e.start_time, zone), zone)).toBe(e.start_time)
    }
  })

  it('a slot time skipped by the spring-forward jump is kept as written', () => {
    const e = mealCalendarEvent({ date: '2026-03-08', meal_type: 'snack', title: 'X' }, settingsWith({ snack: '02:30' }))
    expect(e).toMatchObject({ start_time: '2026-03-08T02:30:00', end_time: '2026-03-08T03:15:00' })
  })

  it('does not depend on the host time zone', () => {
    // The shared and mobile vitest runs also go through TZ=Pacific/Auckland; this pins one literal result.
    expect(mealCalendarEvent({ date: '2026-09-27', meal_type: 'dinner', title: 'X' })).toEqual({
      title: 'X',
      start_time: '2026-09-27T18:00:00',
      end_time: '2026-09-27T18:45:00',
    })
  })
})
