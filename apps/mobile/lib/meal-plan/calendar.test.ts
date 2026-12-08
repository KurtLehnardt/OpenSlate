import { describe, expect, it } from 'vitest'
import { DEFAULT_MEAL_TIMES, MEAL_SLOTS, mealEventTitle } from '../meal-event-time'
import { isWallClock, parseWallClock } from '../wallclock'
import { mealCalendarEvent, mealCalendarEvents, type CalendarMeal } from './calendar'

const TZ = 'America/New_York'
const settingsWith = (meal_times: unknown) => ({ meal_plan: { meal_times } })
const meal = (meal_type: string, date = '2026-12-09', title = 'X'): CalendarMeal => ({ date, meal_type, title })

describe('mealCalendarEvent: slot times', () => {
  it('uses the default time of each slot when settings have none', () => {
    const got = MEAL_SLOTS.map((slot) => mealCalendarEvent(meal(slot), undefined, TZ))
    expect(got.map((e) => [e.start_time, e.end_time])).toEqual([
      ['2026-12-09T08:00:00', '2026-12-09T08:45:00'],
      ['2026-12-09T12:00:00', '2026-12-09T12:45:00'],
      ['2026-12-09T18:00:00', '2026-12-09T18:45:00'],
      ['2026-12-09T15:00:00', '2026-12-09T15:45:00'],
    ])
    expect(MEAL_SLOTS.map((slot) => mealCalendarEvent(meal(slot), undefined, TZ).start_time.slice(11, 16))).toEqual(MEAL_SLOTS.map((s) => DEFAULT_MEAL_TIMES[s]))
  })

  it('uses the household slot times', () => {
    const s = settingsWith({ breakfast: '07:30', lunch: '13:15', dinner: '19:00', snack: '16:45' })
    const at = (slot: string) => mealCalendarEvent(meal(slot), s, TZ)
    expect(at('breakfast')).toEqual({ title: 'X', start_time: '2026-12-09T07:30:00', end_time: '2026-12-09T08:15:00' })
    expect(at('lunch').start_time).toBe('2026-12-09T13:15:00')
    expect(at('dinner').end_time).toBe('2026-12-09T19:45:00')
    expect(at('snack').end_time).toBe('2026-12-09T17:30:00')
  })

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['an empty object', {}],
    ['meal_plan without meal_times', { meal_plan: {} }],
    ['meal_times of the wrong type', settingsWith('noon')],
    ['a malformed time', settingsWith({ dinner: '6pm' })],
    ['an out-of-range time', settingsWith({ dinner: '25:00' })],
    ['a time that is not text', settingsWith({ dinner: 18 })],
  ])('falls back to the defaults for %s', (_name, settings) => {
    expect(mealCalendarEvent(meal('dinner'), settings, TZ)).toMatchObject({ start_time: '2026-12-09T18:00:00', end_time: '2026-12-09T18:45:00' })
  })

  it('falls back per slot, keeping the valid ones', () => {
    const s = settingsWith({ dinner: 'bad', lunch: '11:30' })
    expect(mealCalendarEvent(meal('lunch'), s, TZ).start_time).toBe('2026-12-09T11:30:00')
    expect(mealCalendarEvent(meal('dinner'), s, TZ).start_time).toBe('2026-12-09T18:00:00')
  })
})

describe('mealCalendarEvent: settings as JSON text (the raw column)', () => {
  const text = JSON.stringify(settingsWith({ dinner: '19:30', snack: '16:00' }))

  it('parses the text', () => {
    expect(mealCalendarEvent(meal('dinner'), text, TZ).start_time).toBe('2026-12-09T19:30:00')
    expect(mealCalendarEvent(meal('snack'), text, TZ).start_time).toBe('2026-12-09T16:00:00')
    expect(mealCalendarEvent(meal('lunch'), text, TZ).start_time).toBe('2026-12-09T12:00:00')
  })

  it.each(['', 'not json', '"dinner"', '[]', '5', 'null', '{"meal_plan":'])('text %j gives the defaults', (bad) => {
    expect(mealCalendarEvent(meal('dinner'), bad, TZ).start_time).toBe('2026-12-09T18:00:00')
  })
})

describe('mealCalendarEvent: crossing midnight', () => {
  it.each([
    ['23:15', '2026-12-09', '2026-12-09T23:15:00', '2026-12-10T00:00:00'],
    ['23:30', '2026-12-09', '2026-12-09T23:30:00', '2026-12-10T00:15:00'],
    ['23:59', '2026-12-09', '2026-12-09T23:59:00', '2026-12-10T00:44:00'],
    ['23:30', '2026-11-30', '2026-11-30T23:30:00', '2026-12-01T00:15:00'],
    ['23:30', '2026-12-31', '2026-12-31T23:30:00', '2027-01-01T00:15:00'],
    ['23:45', '2027-02-28', '2027-02-28T23:45:00', '2027-03-01T00:30:00'],
    ['23:45', '2028-02-28', '2028-02-28T23:45:00', '2028-02-29T00:30:00'],
    ['23:45', '2028-02-29', '2028-02-29T23:45:00', '2028-03-01T00:30:00'],
    ['00:00', '2026-12-09', '2026-12-09T00:00:00', '2026-12-09T00:45:00'],
  ])('a snack at %s on %s', (time, date, start, end) => {
    expect(mealCalendarEvent(meal('snack', date), settingsWith({ snack: time }), TZ)).toMatchObject({ start_time: start, end_time: end })
  })

  it('every start and end passes the wall-clock check, for every minute of a year-end day', () => {
    for (let h = 0; h < 24; h++) {
      for (let m = 0; m < 60; m++) {
        const t = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
        const e = mealCalendarEvent(meal('snack', '2026-12-31'), settingsWith({ snack: t }), TZ)
        expect(isWallClock(e.start_time)).toBe(true)
        expect(isWallClock(e.end_time)).toBe(true)
        expect(e.end_time > e.start_time).toBe(true)
      }
    }
  })
})

describe('mealCalendarEvent: daylight saving (the household zone)', () => {
  const gap = [
    ['America/New_York', '2026-03-08', '02:30', '2026-03-08T03:30:00', '2026-03-08T04:15:00'],
    ['America/New_York', '2026-03-08', '02:00', '2026-03-08T03:00:00', '2026-03-08T03:45:00'],
    ['Pacific/Auckland', '2026-09-27', '02:30', '2026-09-27T03:30:00', '2026-09-27T04:15:00'],
  ] as const

  it.each(gap)('%s %s: a slot at %s inside the skipped hour is resolved forward, and the event is a real 45 minutes', (zone, date, time, start, end) => {
    const e = mealCalendarEvent(meal('snack', date), settingsWith({ snack: time }), zone)
    expect(e).toMatchObject({ start_time: start, end_time: end })
    expect(parseWallClock(e.end_time, zone).getTime() - parseWallClock(e.start_time, zone).getTime()).toBe(45 * 60_000)
  })

  it.each([undefined, null, '', 5])('a missing time zone (%j) throws: P6 must pass households.timezone', (tz) => {
    expect(() => mealCalendarEvent(meal('dinner'), undefined, tz as never)).toThrow(/households\.timezone/)
    expect(() => mealCalendarEvents([meal('dinner')], undefined, tz as never)).toThrow(/households\.timezone/)
  })

  it('an unknown zone keeps the time as written instead of throwing', () => {
    expect(mealCalendarEvent(meal('snack', '2026-03-08'), settingsWith({ snack: '02:30' }), 'Not/AZone')).toMatchObject({ start_time: '2026-03-08T02:30:00' })
  })

  it('an ordinary time on a transition day is untouched', () => {
    expect(mealCalendarEvent(meal('dinner', '2026-03-08'), undefined, 'America/New_York')).toMatchObject({
      start_time: '2026-03-08T18:00:00',
      end_time: '2026-03-08T18:45:00',
    })
  })
})

describe('event title (one rule, shared with events.upsertForMeal)', () => {
  it.each([
    ['the meal title', 'Pasta', 'dinner', 'Pasta'],
    ['trims it', '  Pasta  ', 'dinner', 'Pasta'],
    ['trims tabs and new lines', '\tPasta\n', 'lunch', 'Pasta'],
    ['keeps inner text as written', 'Mac & Cheese (kids)', 'lunch', 'Mac & Cheese (kids)'],
    ['an empty title becomes the slot name', '', 'dinner', 'Dinner'],
    ['a blank title becomes the slot name', '   ', 'breakfast', 'Breakfast'],
    ['a snack', '', 'snack', 'Snack'],
    ['a blank title and an unknown slot', ' ', 'brunch', 'Meal'],
  ])('%s', (_name, title, slot, expected) => {
    expect(mealEventTitle({ title, meal_type: slot })).toBe(expected)
    expect(slot === 'brunch' ? expected : mealCalendarEvent(meal(slot, '2026-12-09', title), undefined, TZ).title).toBe(expected)
  })

  it('a title that is not text becomes the slot name', () => {
    expect(mealEventTitle({ title: null, meal_type: 'dinner' })).toBe('Dinner')
    expect(mealEventTitle({ title: 5, meal_type: 'dinner' })).toBe('Dinner')
    expect(mealEventTitle({})).toBe('Meal')
  })
})

describe('mealCalendarEvent: errors and lists', () => {
  it('throws on an unknown slot or a bad date', () => {
    expect(() => mealCalendarEvent(meal('brunch'), undefined, TZ)).toThrow(/meal_type/)
    expect(() => mealCalendarEvent(meal('dinner', '2026-02-30'), undefined, TZ)).toThrow(/wall-clock/)
    expect(() => mealCalendarEvent(meal('dinner', 'tomorrow'), undefined, TZ)).toThrow(/mealEventTimes/)
  })

  it('maps many meals in order and throws as a whole on a bad one', () => {
    const meals = [meal('dinner', '2026-12-09', 'A'), meal('lunch', '2026-12-10', 'B')]
    expect(mealCalendarEvents(meals, undefined, TZ).map((e) => e.title)).toEqual(['A', 'B'])
    expect(mealCalendarEvents([], undefined, TZ)).toEqual([])
    expect(() => mealCalendarEvents([...meals, meal('dinner', 'x', 'C')], undefined, TZ)).toThrow()
  })

  it('does not change the meal or the settings', () => {
    const m = Object.freeze(meal('dinner', '2026-12-09', 'Pasta'))
    const s = Object.freeze({ meal_plan: Object.freeze({ meal_times: Object.freeze({ dinner: '19:00' }) }) })
    expect(() => mealCalendarEvent(m, s, TZ)).not.toThrow()
  })
})
