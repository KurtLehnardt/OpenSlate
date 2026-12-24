/**
 * The cost of the repeating meals provider on a month switch (PR #332 review, B1). The month view's range (a week of
 * padding and six weeks) for a household with three daily repeats and one three-times-weekly repeat is about 170
 * occurrences. Placing each one used to take mealEventTimes plus two parseWallClock calls, about 13 Intl
 * formatToParts calls a meal; mealInstants takes one memoised offset lookup per day. Measured locally the cut is
 * about 10x; this pins 3x or more against that per-meal path, on the same rows, so a change that brings Intl back
 * per meal (a ratio near 1) fails here while a loaded CI runner does not. The two paths are timed in alternating
 * rounds, so a GC pause or a busy neighbour hits both alike, and each is the best of 9 rounds. The ratio is
 * dimensionless, so it is not scaled by PERF_BUDGET_SCALE; the bound is loose enough for noise instead.
 */
import { describe, expect, it } from 'vitest'
import type { MealSeriesRecord } from '../../db/rows'
import { mealEventTimes, mealSlotTime } from '../../meal-event-time'
import { seriesOccurrences } from '../../meal-series'
import { parseWallClock } from '../../wallclock'
import { mealSeriesEvents } from './provider'
import { perfBudget } from '../../testing/perf-budget'

const TZ = 'America/New_York'
const row = (id: string, meal_type: MealSeriesRecord['meal_type'], start: string, recurrence = 'RRULE:FREQ=DAILY'): MealSeriesRecord => ({
  id,
  household_id: 'h1',
  meal_type,
  title: 'Tacos',
  recipe_id: null,
  first_dish_id: null,
  extra_dishes: [],
  member_ids: [],
  recurrence,
  start_date: start,
  end_date: null,
  skip_dates: [],
  split_from: null,
  created_at: '2025-01-01T00:00:00.000Z',
  updated_at: '2025-01-01T00:00:00.000Z',
})
const ROWS = [
  row('a', 'breakfast', '2025-01-06'),
  row('b', 'lunch', '2025-01-06'),
  row('c', 'dinner', '2025-01-06'),
  row('d', 'snack', '2025-03-03', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR'),
]
const RANGE = { start: parseWallClock('2026-11-23T00:00:00', TZ), end: parseWallClock('2027-01-11T00:00:00', TZ) }
const HOUSEHOLD = { id: 'h1', timezone: TZ, settings: {} }

/** The per-meal path the provider used before: expansion, then mealEventTimes and two parseWallClock calls a meal. */
function perMealPath(): number {
  let n = 0
  for (const { series, date } of seriesOccurrences(ROWS, '2026-11-22', '2027-01-11')) {
    const wall = mealEventTimes(date, mealSlotTime({}, series.meal_type), TZ)
    parseWallClock(wall.start, TZ)
    parseWallClock(wall.end, TZ)
    n++
  }
  return n
}

/** The best time per call of each function over `rounds` rounds of `calls` calls, the two taken in alternating rounds. */
function bestPair(a: () => unknown, b: () => unknown, rounds = 9, calls = 10): [number, number] {
  for (let i = 0; i < 3; i++) {
    a()
    b()
  }
  const min: [number, number] = [Infinity, Infinity]
  const fns = [a, b]
  for (let r = 0; r < rounds; r++) {
    for (const k of r % 2 === 0 ? [0, 1] : [1, 0]) {
      const t = performance.now()
      for (let i = 0; i < calls; i++) fns[k]()
      min[k] = Math.min(min[k], (performance.now() - t) / calls)
    }
  }
  return min
}

describe('the meal provider on a month range', () => {
  it('lists the month at least 3x faster than placing each meal with the full wall-clock path (about 10x measured)', () => {
    expect(mealSeriesEvents({ household: HOUSEHOLD, rows: ROWS, range: RANGE }).length).toBeGreaterThan(150)
    const [before, after] = bestPair(perMealPath, () => mealSeriesEvents({ household: HOUSEHOLD, rows: ROWS, range: RANGE }))
    // Printed so a run shows the numbers (node; Hermes on the iPad is slower for both).
    console.log(`meal provider, month range: per-meal path ${before.toFixed(2)} ms, provider ${after.toFixed(2)} ms, ${(before / after).toFixed(1)}x`)
    expect(before / after).toBeGreaterThanOrEqual(3)
  }, perfBudget(30_000))
})
