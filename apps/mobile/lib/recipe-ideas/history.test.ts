/**
 * The meal history (docs/specs/recipe-ideas.md 3.2) on real SQL, with the rows
 * written the way the app writes them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'
import { householdTodayKey } from '../dates'
import { addDaysToKey } from '../meal-week'
import type { Repos } from '../db/repos/types'
import { buildMealHistory, historyRange, readHistoryRows, repeatDays, sameHistoryRows, type MealHistory } from './history'
import type { MealRecord, MealSeriesRecord } from '../db/rows'
import { buildMealRule, seriesDays } from '../meal-series'
import { MAX_MEAL_REPEAT_WEEKS } from '../db/row-validator'
import { WEEKDAY_CODES } from '../event-repeat'

vi.mock('react-native-get-random-values', () => ({}))
const { createRepos } = await import('../db/repos')

/** A Saturday, six days after the clocks change in the United States (14 March 2027). */
const TODAY = '2027-03-20'
const day = (n: number) => addDaysToKey(TODAY, n)

let db: ReturnType<typeof openNodeDriver>
let repos: Repos
let ids: Record<string, string>
const ZONE = process.env.TZ

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`INSERT INTO households (id, name, settings) VALUES ('h1', 'Home', '{"meal_plan":{"add_to_calendar":false}}');`)
  repos = createRepos(db)
  ids = {}
  for (const title of ['Tacos', 'Chicken and rice', 'Beef stew', 'Soup', 'Salad']) await recipe(title)
})
afterEach(() => {
  db.close()
  vi.useRealTimers()
  if (ZONE === undefined) delete process.env.TZ
  else process.env.TZ = ZONE
})

const recipe = async (title: string, key = title) => {
  const r = await repos.recipes.create({ household_id: 'h1', title, description: null, ingredients: [], instructions: [], tags: [], source: 'manual' })
  ids[key] = r.id
  return r.id
}

const meal = (date: string, dishes: { title: string; recipe?: string }[], meal_type: 'lunch' | 'dinner' = 'dinner') =>
  repos.meals.upsertSlot({
    household_id: 'h1',
    date,
    meal_type,
    title: dishes[0].title,
    dishes: dishes.map((d) => ({ title: d.title, recipe_id: d.recipe ? ids[d.recipe] : null })),
  })

const repeat = (start_date: string, recurrence: string, title: string, recipeKey = title) =>
  repos.mealSeries.create({
    household_id: 'h1',
    meal_type: 'dinner',
    dishes: [{ title, recipe_id: ids[recipeKey] }],
    recurrence,
    start_date,
  })

async function history(today = TODAY, through?: string): Promise<MealHistory> {
  const rows = await readHistoryRows(repos, 'h1', today, through)
  return buildMealHistory({ ...rows, today, through, recipes: await repos.recipes.list('h1') })
}

const of = (h: MealHistory, key: string) => h.get(ids[key])

describe('what counts', () => {
  it('reports the last day, the uses of 180 days and the coming 7 days, across weeks and months', async () => {
    for (const n of [-40, -19, -3, 0, 2, 6, 7]) await meal(day(n), [{ title: 'Tacos', recipe: 'Tacos' }])
    expect(of(await history(), 'Tacos')).toEqual({ lastDate: '2027-03-17', count: 3, upcoming: ['2027-03-20', '2027-03-22', '2027-03-26'] })
  })

  it('reads 366 days back and counts 180', async () => {
    await meal(day(-367), [{ title: 'Soup', recipe: 'Soup' }])
    await meal(day(-366), [{ title: 'Salad', recipe: 'Salad' }])
    await meal(day(-181), [{ title: 'Tacos', recipe: 'Tacos' }])
    await meal(day(-180), [{ title: 'Beef stew', recipe: 'Beef stew' }])
    const h = await history()
    expect(of(h, 'Soup')).toBeUndefined()
    expect(of(h, 'Salad')).toEqual({ lastDate: day(-366), count: 0, upcoming: [] })
    expect(of(h, 'Tacos')).toEqual({ lastDate: day(-181), count: 0, upcoming: [] })
    expect(of(h, 'Beef stew')).toEqual({ lastDate: day(-180), count: 1, upcoming: [] })
  })

  it('counts every linked dish, and a meal once however many of its dishes name the recipe', async () => {
    await meal(day(-2), [{ title: 'Tacos', recipe: 'Tacos' }, { title: 'Side salad', recipe: 'Salad' }, { title: 'More salad', recipe: 'Salad' }])
    await meal(day(-2), [{ title: 'Salad', recipe: 'Salad' }], 'lunch')
    const h = await history()
    expect(of(h, 'Tacos')).toEqual({ lastDate: day(-2), count: 1, upcoming: [] })
    expect(of(h, 'Salad')).toEqual({ lastDate: day(-2), count: 2, upcoming: [] })
  })

  it('counts a typed title only when exactly one recipe has it, ignoring case and spaces', async () => {
    await meal(day(-1), [{ title: '  beef  STEW ' }])
    await meal(day(-2), [{ title: 'Chicken andrice' }, { title: 'soup' }])
    await meal(day(-3), [{ title: 'Stew' }])
    await recipe('SOUP', 'second soup')
    const h = await history()
    expect(of(h, 'Beef stew')?.lastDate).toBe(day(-1))
    expect(of(h, 'Chicken and rice')?.lastDate).toBe(day(-2))
    expect(of(h, 'Soup')).toBeUndefined() // two recipes have the title
    expect(of(h, 'second soup')).toBeUndefined()
    expect(h.size).toBe(2)
  })

  it('leaves out a deleted recipe, as the first dish and as an extra one', async () => {
    await meal(day(-1), [{ title: 'Tacos', recipe: 'Tacos' }, { title: 'Green salad', recipe: 'Salad' }])
    await repeat(day(-14), 'RRULE:FREQ=WEEKLY;BYDAY=SA', 'Tacos')
    await repos.recipes.remove(ids['Tacos'])
    await repos.recipes.remove(ids['Salad'])
    expect((await history()).size).toBe(0)
  })

  it('a link that names no recipe counts for nothing', async () => {
    const rows = { meals: [{ ...(await meal(day(-1), [{ title: 'Tacos', recipe: 'Tacos' }])), recipe_id: 'gone' }], series: [] }
    expect(buildMealHistory({ ...rows, today: TODAY, recipes: await repos.recipes.list('h1') }).size).toBe(0)
  })

  it('reads further than the coming week only when asked to', async () => {
    await meal(day(12), [{ title: 'Soup', recipe: 'Soup' }])
    expect((await history()).size).toBe(0)
    expect(of(await history(TODAY, day(12)), 'Soup')).toEqual({ lastDate: null, count: 0, upcoming: [day(12)] })
    expect(historyRange(TODAY, day(-30))).toEqual({ from: day(-366), to: day(6) })
  })
})

describe('repeating meals', () => {
  it('counts each day they show on, across a change of daylight saving', async () => {
    await repeat('2027-02-20', 'RRULE:FREQ=WEEKLY;BYDAY=SA', 'Tacos')
    // 20 and 27 February, 6 and 13 March before today; today and no other day of the coming week.
    expect(of(await history(), 'Tacos')).toEqual({ lastDate: '2027-03-13', count: 4, upcoming: ['2027-03-20'] })
  })

  it('a daily one has every day on both sides of the change', async () => {
    await repeat('2027-03-10', 'RRULE:FREQ=DAILY', 'Soup')
    expect(of(await history(), 'Soup')).toEqual({ lastDate: '2027-03-19', count: 10, upcoming: [0, 1, 2, 3, 4, 5, 6].map(day) })
  })

  it('a skipped day does not count, and an edited day counts what it was changed to', async () => {
    const s = await repeat('2027-02-20', 'RRULE:FREQ=WEEKLY;BYDAY=SA', 'Tacos')
    await repos.mealSeries.skipDay(s.id, '2027-03-13')
    await repos.mealSeries.editDay(s.id, '2027-03-06', [{ title: 'Beef stew', recipe_id: ids['Beef stew'] }])
    const h = await history()
    expect(of(h, 'Tacos')).toEqual({ lastDate: '2027-02-27', count: 2, upcoming: ['2027-03-20'] })
    expect(of(h, 'Beef stew')).toEqual({ lastDate: '2027-03-06', count: 1, upcoming: [] })
  })

  it('a stopped and changed repeat counts each part', async () => {
    const s = await repeat('2027-02-20', 'RRULE:FREQ=WEEKLY;BYDAY=SA', 'Tacos')
    await repos.mealSeries.editFrom(s.id, '2027-03-06', { dishes: [{ title: 'Soup', recipe_id: ids['Soup'] }] })
    const h = await history()
    expect(of(h, 'Tacos')).toEqual({ lastDate: '2027-02-27', count: 2, upcoming: [] })
    expect(of(h, 'Soup')).toEqual({ lastDate: '2027-03-13', count: 2, upcoming: ['2027-03-20'] })
  })
})

describe('days of the household, not of the device', () => {
  it("splits past and coming by the household's today, whatever zone the device is in", async () => {
    await meal('2027-03-20', [{ title: 'Tacos', recipe: 'Tacos' }])
    await meal('2027-03-13', [{ title: 'Soup', recipe: 'Soup' }])
    await repeat('2027-03-14', 'RRULE:FREQ=DAILY', 'Salad')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-03-20T23:30:00Z')) // 20 March in New York, 21 March in Auckland

    for (const device of ['UTC', 'America/New_York', 'Pacific/Auckland', 'America/Santiago']) {
      process.env.TZ = device
      const newYork = await history(householdTodayKey('America/New_York'))
      expect(of(newYork, 'Tacos'), device).toEqual({ lastDate: null, count: 0, upcoming: ['2027-03-20'] })
      expect(of(newYork, 'Salad')?.count, device).toBe(6)
      const auckland = await history(householdTodayKey('Pacific/Auckland'))
      expect(of(auckland, 'Tacos'), device).toEqual({ lastDate: '2027-03-20', count: 1, upcoming: [] })
      expect(of(auckland, 'Soup'), device).toEqual({ lastDate: '2027-03-13', count: 1, upcoming: [] })
      expect(of(auckland, 'Salad')?.count, device).toBe(7)
    }
  })
})

describe('repeating meals, counted by day number', () => {
  it('gives the days seriesDays gives: random rules, ends, skipped days, splits and clock changes', () => {
    let state = 7
    const int = (n: number) => (state = (state * 48271) % 2147483647) % n
    const near = (n: number) => addDaysToKey('2026-01-01', int(n))
    const invalid = ['RRULE:FREQ=MONTHLY', 'RRULE:FREQ=DAILY;INTERVAL=2', 'RRULE:FREQ=WEEKLY', 'nonsense']
    let compared = 0
    for (const device of ['UTC', 'America/New_York', 'Australia/Lord_Howe', 'America/Santiago']) {
      process.env.TZ = device
      for (let run = 0; run < 150; run++) {
        const rows: MealSeriesRecord[] = []
        let start = near(700)
        for (let member = 0; member <= int(3); member++) {
          const interval = 1 + int(MAX_MEAL_REPEAT_WEEKS)
          const byDay = WEEKDAY_CODES.filter(() => int(3) === 0)
          const rule = int(10) === 0 ? invalid[int(invalid.length)] : buildMealRule({ freq: int(3) === 0 ? 'DAILY' : 'WEEKLY', interval, byDay }, start)
          rows.push({
            id: `${run}-${member}`,
            split_from: member === 0 ? null : `${run}-0`,
            start_date: start,
            end_date: int(3) === 0 ? addDaysToKey(start, int(200)) : null,
            skip_dates: Array.from({ length: int(12) }, () => addDaysToKey(start, int(120))),
            recurrence: rule,
          } as MealSeriesRecord)
          start = addDaysToKey(start, 1 + int(150))
        }
        const from = near(800)
        const to = addDaysToKey(from, int(420) - 10)
        const got = new Map(repeatDays(rows, from, to).map((o) => [o.series.id, o.days]))
        for (const s of rows) {
          const want = seriesDays(s, rows, from, to)
          expect(got.get(s.id) ?? [], `${device} ${JSON.stringify([rows, from, to, s.id])}`).toEqual(want)
          compared += want.length
        }
      }
    }
    expect(compared).toBeGreaterThan(20_000)
  })
})

describe('reads', () => {
  it('takes six statements for a year of meals, and finds each once', async () => {
    for (let n = -366; n < 7; n++) await meal(day(n), [{ title: 'Tacos', recipe: 'Tacos' }])
    await repeat(day(-300), 'RRULE:FREQ=WEEKLY;BYDAY=' + 'SU,MO,TU,WE,TH,FR,SA'.split(',')[new Date(`${day(-300)}T12:00:00Z`).getUTCDay()], 'Soup')
    const statements: string[] = []
    const all = db.all.bind(db)
    const get = db.get.bind(db)
    db.all = ((sql: string, params?: never) => (statements.push(sql), all(sql, params))) as typeof db.all
    db.get = ((sql: string, params?: never) => (statements.push(sql), get(sql, params))) as typeof db.get
    const rows = await readHistoryRows(createRepos(db), 'h1', TODAY)
    expect(statements).toHaveLength(6) // the repeating meals, and the meals in five parts
    expect(new Set(rows.meals.map((m) => m.date)).size).toBe(373)
    expect(rows.meals).toHaveLength(373)
  })
})

describe('sameHistoryRows', () => {
  const row = { id: 'a', updated_at: '1', title: 'Soup', recipe_id: null }
  const rows = (...meals: object[]) => ({ meals: meals as MealRecord[], series: [] })
  const repeats = (...series: object[]) => ({ meals: [], series: series as MealSeriesRecord[] })

  it('is true for the same rows read again', () => {
    expect(sameHistoryRows(rows(row, { ...row, id: 'b' }), rows({ ...row }, { ...row, id: 'b' }))).toBe(true)
  })

  it.each([
    ['another row', { id: 'b' }],
    ['a newer version', { updated_at: '2' }],
    ['another title', { title: 'Stew' }],
    ['another recipe', { recipe_id: 'r' }],
  ])('is false for as many rows with %s', (_what, change) => {
    expect(sameHistoryRows(rows(row), rows({ ...row, ...change }))).toBe(false)
    expect(sameHistoryRows(repeats(row), repeats({ ...row, ...change }))).toBe(false)
  })

  it('is false for another number of rows', () => {
    expect(sameHistoryRows(rows(row), rows(row, { ...row, id: 'b' }))).toBe(false)
    expect(sameHistoryRows(rows(row, { ...row, id: 'b' }), rows(row))).toBe(false)
  })
})
