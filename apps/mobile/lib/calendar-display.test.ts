/**
 * The week start: every start day over month ends, year ends and both daylight
 * saving changes, and the two "usual" starts (calendar Sunday, meal plan Monday).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { afterMidnight,
  CALENDAR_WEEK_START,
  DEFAULT_CALENDAR_DISPLAY,
  MEAL_WEEK_START,
  WEEK_START_CHOICES,
  calendarWeekStart,
  isWeekend,
  mealWeekStart,
  midWeek,
  orderedWeekdays,
  parseCalendarDisplay,
  startOfWeek,
  weekColumn,
  type WeekStartDay,
} from './calendar-display'
import { weekDateKeys, weekOffsetOf, weekStart } from './meal-week'

const STARTS: WeekStartDay[] = [0, 1, 6]
const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

let tz: string | undefined
beforeAll(() => {
  tz = process.env.TZ
  process.env.TZ = 'America/New_York'
})
afterAll(() => {
  process.env.TZ = tz
})

describe('startOfWeek', () => {
  // [day, start on Sunday, on Monday, on Saturday]
  const cases: [string, string, string, string][] = [
    // Year end: Fri 1 Jan 2027.
    ['2027-01-01', '2026-12-27', '2026-12-28', '2026-12-26'],
    // Month end: Tue 1 Dec 2026.
    ['2026-12-01', '2026-11-29', '2026-11-30', '2026-11-28'],
    // Spring forward, Sunday 8 March 2026: the day itself and the Monday after it.
    ['2026-03-08', '2026-03-08', '2026-03-02', '2026-03-07'],
    ['2026-03-09', '2026-03-08', '2026-03-09', '2026-03-07'],
    // Fall back, Sunday 1 November 2026.
    ['2026-11-01', '2026-11-01', '2026-10-26', '2026-10-31'],
    ['2026-11-02', '2026-11-01', '2026-11-02', '2026-10-31'],
    // Each start day itself.
    ['2026-12-26', '2026-12-20', '2026-12-21', '2026-12-26'],
    ['2026-12-27', '2026-12-27', '2026-12-21', '2026-12-26'],
    ['2026-12-28', '2026-12-27', '2026-12-28', '2026-12-26'],
  ]
  it.each(cases)('%s', (day, sun, mon, sat) => {
    const [y, m, d] = day.split('-').map(Number)
    for (const [start, want] of [[0, sun], [1, mon], [6, sat]] as const) {
      // Late in the evening, so a shift by hours would change the day.
      const got = startOfWeek(new Date(y, m - 1, d, 23, 30), start)
      expect(key(got), `start ${start}`).toBe(want)
      expect([got.getHours(), got.getMinutes()]).toEqual([0, 0])
      expect(got.getDay()).toBe(start)
    }
  })

  it('agrees with the meal planner week (lib/meal-week.ts) for every start on every day of a year', () => {
    for (let i = 0; i < 370; i++) {
      const noon = new Date(2026, 0, 1 + i, 12)
      for (const start of STARTS) {
        expect(weekStart(noon, 'America/New_York', start)).toBe(key(startOfWeek(noon, start)))
        const keys = weekDateKeys(noon, 'America/New_York', 0, start)
        expect(keys).toContain(key(noon))
        expect(new Set(keys).size).toBe(7)
        expect(weekOffsetOf(key(noon), noon, 'America/New_York', start)).toBe(0)
      }
    }
  })

  it('the middle of a week stays in the same week, for the most part, whatever the start', () => {
    for (const from of STARTS) {
      const shown = startOfWeek(new Date(2027, 0, 14), from)
      const middle = midWeek(shown)
      for (const to of STARTS) {
        const first = startOfWeek(middle, to)
        // At least five of the seven days shown before are still shown.
        const apart = Math.abs(Math.round((first.getTime() - shown.getTime()) / 86_400_000))
        expect(apart, `${from} to ${to}`).toBeLessThanOrEqual(2)
      }
    }
  })
})

describe('weekday order', () => {
  it('starts on the chosen day and holds all seven', () => {
    expect(orderedWeekdays(0)).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(orderedWeekdays(1)).toEqual([1, 2, 3, 4, 5, 6, 0])
    expect(orderedWeekdays(6)).toEqual([6, 0, 1, 2, 3, 4, 5])
  })

  it('weekColumn is the place of a weekday in that order', () => {
    for (const start of STARTS) orderedWeekdays(start).forEach((day, column) => expect(weekColumn(day, start)).toBe(column))
  })

  it('the weekend is Saturday and Sunday', () => {
    expect([0, 1, 2, 3, 4, 5, 6].filter(isWeekend)).toEqual([0, 6])
  })
})

describe('the setting', () => {
  it('is off, with no week start chosen: the calendar stays on Sunday and the meal plan on Monday', () => {
    expect(DEFAULT_CALENDAR_DISPLAY).toEqual({ weekStart: null, dimPast: false, shadeWeekends: false })
    expect([CALENDAR_WEEK_START, MEAL_WEEK_START]).toEqual([0, 1])
    expect([calendarWeekStart(null), mealWeekStart(null)]).toEqual([0, 1])
    for (const start of STARTS) expect([calendarWeekStart(start), mealWeekStart(start)]).toEqual([start, start])
  })

  it('offers the usual start and Sunday, Monday and Saturday', () => {
    expect(WEEK_START_CHOICES.map((c) => c.value)).toEqual([null, 0, 1, 6])
  })

  it('reads a stored value and ignores what is not one', () => {
    expect(parseCalendarDisplay('{"weekStart":6,"dimPast":true,"shadeWeekends":true}')).toEqual({ weekStart: 6, dimPast: true, shadeWeekends: true })
    expect(parseCalendarDisplay('{"weekStart":0}')).toEqual({ weekStart: 0, dimPast: false, shadeWeekends: false })
    for (const junk of [null, '', 'banana', '7', '[]', 'null', '{"weekStart":3,"dimPast":"yes","shadeWeekends":1}', '{"weekStart":"1"}']) {
      expect(parseCalendarDisplay(junk), String(junk)).toEqual(DEFAULT_CALENDAR_DISPLAY)
    }
  })
})

describe('afterMidnight', () => {
  const day = (m: number, d: number) => new Date(2026, m - 1, d, 0, 0, 1)
  const shown = (selected: Date, month = selected, week = selected) => ({ selected, month, week })

  it('moves what showed today on to the new today', () => {
    const next = afterMidnight(shown(day(12, 5)), '2026-12-05', day(12, 6), 0)
    expect(next.selected).toEqual(day(12, 6))
    expect(next.week).toEqual(day(12, 6))
    // Still December: the month is the same object, so nothing is read again.
    expect(next.month).toEqual(day(12, 5))
  })

  it('takes the month along over a month end, when it showed today', () => {
    expect(afterMidnight(shown(day(11, 30)), '2026-11-30', day(12, 1), 0).month).toEqual(new Date(2026, 11, 1))
    expect(afterMidnight(shown(day(11, 30), day(10, 1)), '2026-11-30', day(12, 1), 0).month).toEqual(day(10, 1))
  })

  it('leaves a chosen day, and the month it is in', () => {
    const chosen = shown(day(11, 12), day(11, 30), day(11, 30))
    const next = afterMidnight(chosen, '2026-11-30', day(12, 1), 0)
    expect(next.selected).toBe(chosen.selected)
    expect(next.month).toBe(chosen.month)
  })

  it('leaves the kept day and its month, also when it was today; a different selection follows again', () => {
    const chosen = shown(day(11, 30))
    const next = afterMidnight(chosen, '2026-11-30', day(12, 1), 0, chosen.selected)
    expect(next.selected).toBe(chosen.selected)
    expect(next.month).toBe(chosen.month)
    expect(afterMidnight(shown(day(11, 30)), '2026-11-30', day(12, 1), 0, chosen.selected).selected).toEqual(day(12, 1))
  })

  it('leaves a week that did not show today; follows one that did, over its end', () => {
    // Saturday 5 December to Sunday 6: a new week from Sunday, the same week from Monday.
    const other = shown(day(12, 5), day(12, 5), day(12, 20))
    expect(afterMidnight(other, '2026-12-05', day(12, 6), 0).week).toBe(other.week)
    const earlier = shown(day(12, 20), day(12, 5), day(12, 1))
    expect(afterMidnight(earlier, '2026-12-05', day(12, 6), 0).week).toEqual(day(12, 6))
  })
})
