/**
 * Repeating meals on the calendar (meal planner depth P7, issue #311; spec 8 and 10.7): the read-only meal_series
 * provider. The pure core (mealSeriesEvents) and the provider over fake reads are tested here; the provider over a
 * real migrated database (nothing written, a skip or an edit shown at once) is in ./provider-db.test.ts.
 */
import { describe, expect, it } from 'vitest'
import type { MealSeriesRecord } from '../../db/rows'
import { mealEventTimes } from '../../meal-event-time'
import { addDays } from '../../task-schedule'
import { parseWallClock } from '../../wallclock'
import {
  createMealSeriesProvider,
  dayOfMealSeriesEventId,
  mealInstants,
  mealSeriesEvents,
  mealWeekRoute,
  routeForMealSeriesEvent,
  type MealSeriesHousehold,
} from './provider'
import { perfBudget } from '../../testing/perf-budget'

const TZ = 'America/New_York'
const series = (over: Partial<MealSeriesRecord> = {}): MealSeriesRecord => ({
  id: 's1',
  household_id: 'h1',
  meal_type: 'dinner',
  title: 'Tacos',
  recipe_id: null,
  first_dish_id: null,
  extra_dishes: [],
  member_ids: [],
  recurrence: 'RRULE:FREQ=DAILY',
  start_date: '2027-01-04',
  end_date: null,
  skip_dates: [],
  split_from: null,
  created_at: '2027-01-01T00:00:00.000Z',
  updated_at: '2027-01-01T00:00:00.000Z',
  ...over,
})
const household = (settings: unknown = {}, timezone = TZ): MealSeriesHousehold => ({ id: 'h1', timezone, settings })
/** The household days [from, to) as instants, as the calendar asks (wallClockRange). */
const days = (from: string, to: string, tz = TZ) => ({ start: parseWallClock(`${from}T00:00:00`, tz), end: parseWallClock(`${to}T00:00:00`, tz) })
const list = (rows: MealSeriesRecord[], range = days('2027-01-04', '2027-01-11'), settings: unknown = {}, tz = TZ) =>
  mealSeriesEvents({ household: household(settings, tz), rows, range })

describe('mealSeriesEvents: when and what', () => {
  it('lists each occurrence at the category meal time for 45 minutes, titled like a meal event', () => {
    const events = list([series({ extra_dishes: [{ id: 'd2', title: 'Rice', recipe_id: null }] })])
    expect(events).toHaveLength(7)
    // 18:00 in New York in January is 23:00 UTC.
    expect(events[0].start.toISOString()).toBe('2027-01-04T23:00:00.000Z')
    expect(events[0].end.toISOString()).toBe('2027-01-04T23:45:00.000Z')
    expect(events[0].title).toBe('Tacos, Rice')
    expect(events[0]).toMatchObject({ sourceKind: 'meal_series', allDay: false, readOnly: true, location: null, notes: null })
  })

  it('uses the household meal time and the renamed category (a blank title falls back to its name)', () => {
    const settings = { meal_plan: { meal_times: { dinner: '19:30' }, categories: { dinner: { name: 'Supper' } } } }
    const [first] = list([series({ title: '   ' })], days('2027-01-04', '2027-01-05'), settings)
    expect(first.start.toISOString()).toBe('2027-01-05T00:30:00.000Z')
    expect(first.title).toBe('Supper')
    expect(first.sourceName).toBe('Supper, repeating meal')
  })

  it('keeps 45 minutes on the spring-forward day, and moves a slot time the jump skips forward', () => {
    const rows = [series({ start_date: '2027-03-13' })]
    const range = days('2027-03-13', '2027-03-16')
    const [sat, sun, mon] = list(rows, range)
    // EST (UTC-5) on Saturday, EDT (UTC-4) from Sunday: 18:00 local both days.
    expect(sat.start.toISOString()).toBe('2027-03-13T23:00:00.000Z')
    expect(sun.start.toISOString()).toBe('2027-03-14T22:00:00.000Z')
    expect(sun.end.getTime() - sun.start.getTime()).toBe(45 * 60_000)
    expect(mon.start.toISOString()).toBe('2027-03-15T22:00:00.000Z')

    // A 02:30 breakfast on the night the clocks skip from 02:00 to 03:00: 03:30 to 04:15 EDT.
    const settings = { meal_plan: { meal_times: { breakfast: '02:30' } } }
    const early = list([series({ meal_type: 'breakfast', start_date: '2027-03-14' })], days('2027-03-14', '2027-03-15'), settings)
    expect(early).toHaveLength(1)
    expect(early[0].start.toISOString()).toBe('2027-03-14T07:30:00.000Z')
    expect(early[0].end.toISOString()).toBe('2027-03-14T08:15:00.000Z')
  })

  it('keeps 45 wall-clock minutes on the fall-back day', () => {
    const [sun] = list([series({ start_date: '2026-11-01' })], days('2026-11-01', '2026-11-02'))
    // EST from 02:00 that morning: 18:00 local is 23:00 UTC.
    expect(sun.start.toISOString()).toBe('2026-11-01T23:00:00.000Z')
    expect(sun.end.toISOString()).toBe('2026-11-01T23:45:00.000Z')
  })

  it('lists weekly repeats only on their weekdays, from the start and to the end date', () => {
    const rows = [series({ recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=MO,TH', end_date: '2027-01-14' })]
    const events = list(rows, days('2027-01-01', '2027-01-31'))
    expect(events.map((e) => e.eventId)).toEqual(['s1:2027-01-04', 's1:2027-01-07', 's1:2027-01-11', 's1:2027-01-14'])
  })

  it('lists only occurrences that overlap the range, including one that started before it', () => {
    const settings = { meal_plan: { meal_times: { snack: '23:30' } } }
    const rows = [series({ meal_type: 'snack' })]
    // Tuesday from 00:00: Monday's 23:30 snack runs to 00:15 Tuesday.
    const events = list(rows, days('2027-01-05', '2027-01-06'), settings)
    expect(events.map((e) => e.eventId)).toEqual(['s1:2027-01-04', 's1:2027-01-05'])
    expect(list(rows, { start: new Date('2027-01-05T10:00:00Z'), end: new Date('2027-01-05T10:00:00Z') }, settings)).toEqual([])
  })

  it('has a key unique per occurrence and sorted by start', () => {
    const rows = [series(), series({ id: 's2', meal_type: 'lunch', created_at: '2027-01-02T00:00:00.000Z' })]
    const events = list(rows)
    expect(new Set(events.map((e) => e.key)).size).toBe(14)
    expect(events[0].key).toBe(`meal_series:h1:s2:2027-01-04:${events[0].start.toISOString()}`)
    const starts = events.map((e) => e.start.getTime())
    expect(starts).toEqual([...starts].sort((a, b) => a - b))
  })
})

describe('mealSeriesEvents: what is left out', () => {
  it('lists nothing while "Add to calendar" is off', () => {
    expect(list([series()], undefined, { meal_plan: { add_to_calendar: false } })).toEqual([])
    // It is on by default.
    expect(list([series()], undefined, { meal_plan: {} })).toHaveLength(7)
  })

  it('shows nothing on a skipped day (a day changed with "This day only" is skipped too)', () => {
    const events = list([series({ skip_dates: ['2027-01-06'] })])
    expect(events.map((e) => e.eventId)).not.toContain('s1:2027-01-06')
    expect(events).toHaveLength(6)
  })

  it('shows nothing for a hidden category, and the shown ones still show', () => {
    const settings = { meal_plan: { categories: { dinner: { hidden: true } } } }
    const rows = [series(), series({ id: 's2', meal_type: 'lunch' })]
    const events = list(rows, undefined, settings)
    expect(events).toHaveLength(7)
    expect(events.every((e) => e.eventId.startsWith('s2:'))).toBe(true)
  })

  it('follows the lineage: a split member takes over from its day, an emptied one shows nothing', () => {
    const rows = [
      series({ id: 'root' }),
      series({ id: 'm2', split_from: 'root', start_date: '2027-01-07', title: 'Soup', created_at: '2027-01-02T00:00:00.000Z' }),
      series({ id: 'm3', split_from: 'root', start_date: '2027-01-09', end_date: '2027-01-09', skip_dates: ['2027-01-09'] }),
    ]
    const titles = list(rows).map((e) => `${e.eventId.slice(-10)} ${e.title}`)
    // root to the 6th, m2 on the 7th and 8th; m3 emptied the 9th and ended the lineage.
    expect(titles).toEqual(['2027-01-04 Tacos', '2027-01-05 Tacos', '2027-01-06 Tacos', '2027-01-07 Soup', '2027-01-08 Soup'])
  })
})

describe('mealSeriesEvents: members and colour', () => {
  it("carries the series' members, so the calendar's member filter applies to them", () => {
    const [event] = list([series({ member_ids: ['ann', 'bo'] })])
    expect(event.memberIds).toEqual(['ann', 'bo'])
    expect(list([series()])[0].memberIds).toEqual([])
  })

  it('returns the category swatch key and no colour value', () => {
    const [dinner] = list([series()])
    expect(dinner.swatch).toBe('raspberry')
    expect(dinner.color).toBeNull()
    const settings = { meal_plan: { categories: { dinner: { color: 'basil' } } } }
    expect(list([series()], undefined, settings)[0].swatch).toBe('basil')
    for (const e of list([series()])) expect(JSON.stringify(e)).not.toMatch(/#[0-9a-f]{3,8}\b/i)
  })
})

describe('the route of an occurrence', () => {
  it('opens the Meals tab at the week of the occurrence day', () => {
    const [event] = list([series()], days('2027-01-06', '2027-01-07'))
    expect(routeForMealSeriesEvent(event)).toBe('/(tabs)/meals?week=2027-01-06')
    expect(mealWeekRoute('2027-01-06')).toBe('/(tabs)/meals?week=2027-01-06')
  })

  it('reads the day from the end of the event id, and opens the Meals tab when there is none', () => {
    expect(dayOfMealSeriesEventId('a:b:2027-01-06')).toBe('2027-01-06')
    expect(dayOfMealSeriesEventId('s1')).toBeNull()
    expect(routeForMealSeriesEvent({ eventId: 's1' })).toBe('/(tabs)/meals')
  })
})

describe('createMealSeriesProvider', () => {
  const make = (h: MealSeriesHousehold | null, rows: MealSeriesRecord[]) => {
    const calls: [string, string, string][] = []
    const provider = createMealSeriesProvider({
      getHousehold: async () => h,
      listSeries: async (id, from, to) => {
        calls.push([id, from, to])
        return rows
      },
    })
    return { provider, calls }
  }

  it('reads the series from the day before the range to its last household day', async () => {
    const { provider, calls } = make(household(), [series()])
    const events = await provider.list(days('2027-01-04', '2027-01-11'))
    expect(events).toHaveLength(7)
    expect(calls).toEqual([['h1', '2027-01-03', '2027-01-11']])
  })

  it('reads nothing before onboarding or while "Add to calendar" is off', async () => {
    const none = make(null, [series()])
    expect(await none.provider.list(days('2027-01-04', '2027-01-11'))).toEqual([])
    const off = make(household({ meal_plan: { add_to_calendar: false } }), [series()])
    expect(await off.provider.list(days('2027-01-04', '2027-01-11'))).toEqual([])
    expect(off.calls).toEqual([])
  })

  it('is never active, so it never turns on the poll (its changes refresh it through the invalidation)', async () => {
    const { provider, calls } = make(household(), [series()])
    expect(await provider.isActive()).toBe(false)
    expect(calls).toEqual([])
  })

  it('routes its own events', () => {
    const { provider } = make(household(), [])
    expect(provider.kind).toBe('meal_series')
    expect(provider.routeFor({ eventId: 's1:2027-01-04' } as never)).toBe('/(tabs)/meals?week=2027-01-04')
  })
})

describe('mealInstants: one offset lookup per day gives the same instants as the full path', () => {
  /** The reference: what the provider did per meal before (mealEventTimes, then parseWallClock twice). */
  const reference = (day: string, time: string, tz: string) => {
    const wall = mealEventTimes(day, time, tz)
    return { start: parseWallClock(wall.start, tz).toISOString(), end: parseWallClock(wall.end, tz).toISOString() }
  }
  // New York and London (02:00 / 01:00 changes), Lord Howe (a 30-minute change), Santiago and Beirut (changes at
  // midnight), Kolkata (no DST) and UTC.
  const ZONES = ['America/New_York', 'Europe/London', 'Australia/Lord_Howe', 'America/Santiago', 'Asia/Beirut', 'Asia/Kolkata', 'UTC']
  const TIMES = ['00:00', '00:15', '01:30', '02:30', '12:00', '23:15', '23:30', '23:59']

  /** The zone's offset at noon of `day` (wall clock minus instant), to find the days a change falls between. */
  const noonOffset = (day: string, tz: string) => Date.parse(`${day}T12:00:00Z`) - parseWallClock(`${day}T12:00:00`, tz).getTime()

  /**
   * The days of 2026 and 2027 worth checking in `tz`: every day within 2 of an offset change (a day whose noon
   * offset differs from the next day's), where the fast path must step aside, plus every 7th day, where it is used.
   */
  function gridDays(tz: string): string[] {
    const all: string[] = []
    for (let day = '2026-01-01'; day < '2028-01-01'; day = addDays(day, 1)) all.push(day)
    const offsets = all.map((day) => noonOffset(day, tz))
    const keep = new Set<number>()
    all.forEach((_, i) => {
      if (i % 7 === 0) keep.add(i)
      if (i + 1 < all.length && offsets[i] !== offsets[i + 1]) for (let j = i - 2; j <= i + 3; j++) if (j >= 0 && j < all.length) keep.add(j)
    })
    return [...keep].sort((x, y) => x - y).map((i) => all[i])
  }

  it(
    'agrees around every offset change of two years and on every 7th day, in zones with and without DST, at times around both midnights and the changes',
    () => {
      const bad: string[] = []
      let changeDays = 0
      for (const tz of ZONES) {
        const days = gridDays(tz)
        changeDays += days.length
        for (const day of days) {
          for (const time of TIMES) {
            const got = mealInstants(day, time, tz)
            const want = reference(day, time, tz)
            if (got.start.toISOString() !== want.start || got.end.toISOString() !== want.end) {
              bad.push(`${tz} ${day} ${time}: ${got.start.toISOString()}-${got.end.toISOString()}, want ${want.start}-${want.end}`)
            }
          }
        }
      }
      // The grid is not empty and holds the change days (New York alone has four changes in two years).
      expect(changeDays).toBeGreaterThan(ZONES.length * 100)
      expect(bad).toEqual([])
    },
    60_000
  )

  it('the grid holds the days around each change: New York on the spring-forward and fall-back days of 2027', () => {
    const days = gridDays('America/New_York')
    for (const day of ['2027-03-12', '2027-03-14', '2027-03-16', '2027-11-05', '2027-11-07', '2027-11-09']) expect(days, day).toContain(day)
  }, perfBudget(30_000))

  it('throws for a zone the engine does not know, as the full path does', () => {
    expect(() => mealInstants('2027-01-04', '18:00', 'Not/AZone')).toThrow()
  })
})
