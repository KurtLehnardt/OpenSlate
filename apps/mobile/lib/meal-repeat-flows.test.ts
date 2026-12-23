/**
 * Repeating meals (meal planner depth P6, issue #310) on a real migrated
 * database: what each change the meal sheet makes writes (spec 5.3), making a
 * meal repeat and changing that repeat from its sheet (#322 review, N1 and
 * N2), Plan my week and "Add week to shopping list" with repeats (section 9),
 * and series through backup and restore.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PLANNER_VERSION, type MealPlan, type PlannedSlot, type PlanSlot } from '@skylite/shared'
import { runMigrations } from './db/migrations'
import { openNodeDriver } from './db/testing/node-driver'
import type { Repos } from './db/repos/types'
import { dishesOf } from './meal-dishes'
import { repeatSeriesId, splitSeriesId } from './meal-series'
import { mealOwnRepeat } from './meal-repeat'
import { runSeriesAction } from './meal-series-action'
import { existingSlots, fixedMeals, initialOptions, initialState, sideDishes, type ReviewData } from './meal-plan/review'

vi.mock('react-native-get-random-values', () => ({}))
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))
const { createRepos } = await import('./db/repos/index')
const { applyMealPlan } = await import('./meal-plan/apply')
const { loadWeekGroceries } = await import('./meal-plan/week-groceries')
const { exportBackup, importBackup } = await import('./db/backup')

let db: ReturnType<typeof openNodeDriver>
let repos: Repos

// The week of Monday 2027-01-04 to Sunday 2027-01-10; 2027-01-05 is a Tuesday.
const MON = '2027-01-04'
const TUE = '2027-01-05'
const WED = '2027-01-06'
const SUN = '2027-01-10'

const ing = (...lines: string[]) => lines.map((item) => ({ item, quantity: '', unit: '' }))
const slot = (date: string, s: PlanSlot, recipeId: string | null, source: PlannedSlot['source'] = 'planned'): PlannedSlot => ({
  date,
  slot: s,
  recipeId,
  source,
  reasons: [],
})
const plan = (slots: PlannedSlot[]): MealPlan => ({ slots, shoppingList: [], warnings: [], excluded: [], seed: 's1', plannerVersion: PLANNER_VERSION })

async function setSettings(settings: unknown) {
  await db.run('UPDATE households SET settings = ? WHERE id = ?', [JSON.stringify(settings), 'h1'])
}

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`
    INSERT INTO households (id, name, timezone, settings) VALUES ('h1', 'Home', 'America/New_York', '{"meal_plan":{"add_to_calendar":false}}');
    INSERT INTO members (id, household_id, name, role, color, sort_order) VALUES ('ann', 'h1', 'Ann', 'admin', '#f00', 0);
  `)
  repos = createRepos(db)
  await repos.recipes.create({ id: 'tacos', household_id: 'h1', title: 'Tacos', ingredients: ing('8 tortillas') })
  await repos.recipes.create({ id: 'rice', household_id: 'h1', title: 'Rice', ingredients: ing('2 cups rice') })
  await repos.recipes.create({ id: 'soup', household_id: 'h1', title: 'Soup', ingredients: ing('1 onion') })
  await repos.lists.create({ id: 'groc', household_id: 'h1', name: 'Groceries', list_type: 'shopping' })
})
afterEach(() => db.close())

/** A daily dinner of tacos with rice from Monday. */
const tacosDaily = (over: Partial<Parameters<Repos['mealSeries']['create']>[0]> = {}) =>
  repos.mealSeries.create({
    household_id: 'h1',
    meal_type: 'dinner',
    dishes: [{ title: 'Tacos', recipe_id: 'tacos' }, { title: 'Rice', recipe_id: 'rice' }],
    recurrence: 'RRULE:FREQ=DAILY',
    start_date: MON,
    ...over,
  })
/** Day -> the series ids showing in the dinner slot, within the week. */
async function days(from = MON, to = SUN): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {}
  for (const o of await repos.mealSeries.occurrences('h1', from, to)) (out[o.date] ??= []).push(o.series.id)
  return out
}
const meals = async () => (await db.all<{ date: string; title: string }>('SELECT date, title FROM meals ORDER BY date')).map((m) => `${m.date} ${m.title}`)
const seriesCount = async () => (await db.get<{ n: number }>('SELECT count(*) AS n FROM meal_series'))!.n

describe('the rows each change of a repeat writes (spec 5.3)', () => {
  it('skip this day adds the day to the covering member and nothing else', async () => {
    const s = await tacosDaily()
    await runSeriesAction(repos.mealSeries, { kind: 'skipDay', seriesId: s.id, day: WED })
    expect((await repos.mealSeries.get(s.id))!.skip_dates).toEqual([WED])
    expect(await seriesCount()).toBe(1)
    expect((await days())[WED]).toBeUndefined()
  })

  it('"This day only" skips the day and writes a meals row with the edited dishes, its event only when the day was on the calendar', async () => {
    const s = await tacosDaily()
    const edited = [...dishesOf(s).map((d) => ({ id: d.id, title: d.title, recipe_id: d.recipe_id })), { title: 'Beans' }]
    await runSeriesAction(repos.mealSeries, { kind: 'editDay', seriesId: s.id, day: TUE, dishes: edited })
    expect((await repos.mealSeries.get(s.id))!.skip_dates).toEqual([TUE])
    const [meal] = await repos.meals.listRange('h1', TUE, TUE)
    expect(dishesOf(meal).map((d) => d.title)).toEqual(['Tacos', 'Rice', 'Beans'])
    expect(await db.get('SELECT id FROM events WHERE meal_id = ?', [meal.id])).toBeFalsy()

    await setSettings({ meal_plan: { add_to_calendar: true } })
    await runSeriesAction(repos.mealSeries, { kind: 'editDay', seriesId: s.id, day: WED, dishes: [{ title: 'Soup', recipe_id: 'soup' }] })
    const [wed] = await repos.meals.listRange('h1', WED, WED)
    expect(await db.get('SELECT id FROM events WHERE meal_id = ?', [wed.id])).toBeTruthy()
  })

  it('"This and future days" writes one row, and the old series ends the day before', async () => {
    const s = await tacosDaily()
    const before = (await repos.mealSeries.get(s.id))!
    const split = await runSeriesAction(repos.mealSeries, { kind: 'editFrom', seriesId: s.id, day: WED, change: { dishes: [{ title: 'Soup', recipe_id: 'soup' }] } })
    expect(split!.id).toBe(splitSeriesId(s.id, WED))
    expect(await seriesCount()).toBe(2)
    expect(await repos.mealSeries.get(s.id)).toEqual(before)
    const d = await days()
    expect(d[TUE]).toEqual([s.id])
    expect(d[WED]).toEqual([split!.id])
  })

  it('stop repeating ends the covering member, and a stopped later member is emptied, never deleted', async () => {
    const s = await tacosDaily()
    const split = (await repos.mealSeries.editFrom(s.id, WED, { dishes: [{ title: 'Soup' }] }))!
    await runSeriesAction(repos.mealSeries, { kind: 'stopFrom', seriesId: split.id, day: WED })
    expect(await repos.mealSeries.get(split.id)).toMatchObject({ end_date: WED, skip_dates: [WED] })
    const d = await days()
    expect(d[TUE]).toEqual([s.id])
    expect(Object.keys(d).filter((k) => k >= WED)).toEqual([])
  })

  it('removing a repeat alone in its lineage on its first day deletes it', async () => {
    const s = await tacosDaily()
    await runSeriesAction(repos.mealSeries, { kind: 'stopFrom', seriesId: s.id, day: MON })
    expect(await seriesCount()).toBe(0)
  })
})

describe('making a meal repeat (spec 5.3)', () => {
  it('keeps the meal and its event, shows the first day once, and opening the meal again shows that repeat', async () => {
    const meal = await repos.meals.upsertSlot({ household_id: 'h1', date: TUE, meal_type: 'dinner', title: 'Tacos', recipe_id: 'tacos' })
    const event = await repos.events.upsertForMeal(meal.id)
    const made = await runSeriesAction(repos.mealSeries, { kind: 'makeRepeat', mealId: meal.id, rule: 'RRULE:FREQ=WEEKLY;BYDAY=TU', endDate: null })
    const R = repeatSeriesId(meal.id)
    expect(made!.id).toBe(R)
    expect(await repos.meals.get(meal.id)).toMatchObject({ title: 'Tacos' })
    expect((await repos.events.listForMeals([meal.id])).map((e) => e.id)).toEqual([event!.id])
    // The meal's own day shows the meal only; the series takes the later days.
    expect((await days(TUE, '2027-01-19'))[TUE]).toBeUndefined()
    expect((await days(TUE, '2027-01-19'))['2027-01-12']).toEqual([R])

    const own = mealOwnRepeat(meal, await repos.mealSeries.lineage(R))!
    expect(own.member.id).toBe(R)
    // Changing it from the meal's sheet edits that series in place (N1): editFrom on the meal's day is refused.
    await expect(repos.mealSeries.editFrom(R, TUE, { recurrence: 'RRULE:FREQ=DAILY' })).rejects.toThrow('This meal does not repeat on that day any more.')
    await runSeriesAction(repos.mealSeries, { kind: 'update', seriesId: own.member.id, change: { recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU,TH', end_date: '2027-01-31' } })
    expect(await seriesCount()).toBe(1)
    expect(await repos.mealSeries.get(R)).toMatchObject({ recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU,TH', end_date: '2027-01-31', skip_dates: [TUE] })
  })

  it('making it repeat again with another rule changes the same series, and the end chosen in the editor is set', async () => {
    const meal = await repos.meals.upsertSlot({ household_id: 'h1', date: TUE, meal_type: 'dinner', title: 'Tacos', recipe_id: 'tacos' })
    await runSeriesAction(repos.mealSeries, { kind: 'makeRepeat', mealId: meal.id, rule: 'RRULE:FREQ=WEEKLY;BYDAY=TU', endDate: '2027-02-02' })
    expect(await repos.mealSeries.get(repeatSeriesId(meal.id))).toMatchObject({ end_date: '2027-02-02' })
    await runSeriesAction(repos.mealSeries, { kind: 'makeRepeat', mealId: meal.id, rule: 'RRULE:FREQ=DAILY', endDate: null })
    expect(await seriesCount()).toBe(1)
    expect(await repos.mealSeries.get(repeatSeriesId(meal.id))).toMatchObject({ recurrence: 'RRULE:FREQ=DAILY', end_date: null })
  })

  it('after a stop that emptied a later member, the repeat ends where that member starts though end_date stays NULL (N2)', async () => {
    const meal = await repos.meals.upsertSlot({ household_id: 'h1', date: TUE, meal_type: 'dinner', title: 'Tacos', recipe_id: 'tacos' })
    const R = repeatSeriesId(meal.id)
    await repos.mealSeries.makeRepeat(meal.id, 'RRULE:FREQ=WEEKLY;BYDAY=TU')
    const later = (await repos.mealSeries.editFrom(R, '2027-01-26', { dishes: [{ title: 'Soup' }] }))!
    await repos.mealSeries.stopFrom(later.id, '2027-01-26')
    expect((await repos.mealSeries.get(R))!.end_date).toBeNull()
    expect(mealOwnRepeat(meal, await repos.mealSeries.lineage(R))!.end).toBe('2027-01-25')
  })
})

describe('Plan my week with repeats (section 9)', () => {
  it('an occurrence counts as an existing meal, and every linked dish goes to the planner', async () => {
    await tacosDaily()
    const existing = existingSlots(await repos.meals.listRange('h1', MON, SUN), await repos.mealSeries.listRange('h1', MON, SUN), MON, SUN)
    expect(existing.get(`${TUE}|dinner`)).toMatchObject({ recipeId: 'tacos', title: 'Tacos and Rice', linkedRecipeIds: ['tacos', 'rice'] })
    const data = { existing, recipes: [], pantry: [], staples: [], householdSize: 2 } as unknown as ReviewData
    const state = initialState({ ...initialOptions(MON), slots: ['dinner'] })
    expect(fixedMeals(state, data).find((m) => m.date === TUE)).toEqual({ date: TUE, slot: 'dinner', recipeId: 'tacos' })
    expect(sideDishes(state, data).filter((x) => x.date === TUE)).toEqual([{ date: TUE, recipeId: 'rice' }])
  })

  it('a slot whose occurrence already has the planned recipe is unchanged; a replace skips that day and writes the meal', async () => {
    const s = await tacosDaily()
    const res = await applyMealPlan(plan([slot(TUE, 'dinner', 'tacos'), slot(WED, 'dinner', 'soup')]), { repos, calendar: false, replace: [{ date: WED, slot: 'dinner' }] })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.summary.slots.map((x) => [x.date, x.status])).toEqual([
      [TUE, 'unchanged'],
      [WED, 'replaced'],
    ])
    expect(res.summary.slots[1]).toMatchObject({ previousRecipeId: 'tacos', previousTitle: 'Tacos' })
    expect(await meals()).toEqual([`${WED} Soup`])
    expect((await repos.mealSeries.get(s.id))!.skip_dates).toEqual([WED])
    expect((await days())[WED]).toBeUndefined()
  })

  it('without a replace an occurrence is the family\'s and is kept', async () => {
    await tacosDaily()
    const res = await applyMealPlan(plan([slot(WED, 'dinner', 'soup')]), { repos, calendar: false })
    expect(res.ok && res.summary.slots[0]).toMatchObject({ status: 'skipped', reason: 'existing_meal', title: 'Tacos' })
    expect(await meals()).toEqual([])
  })

  it('"include existing meals" buys every linked dish of the occurrences', async () => {
    await tacosDaily({ end_date: MON })
    const res = await applyMealPlan(plan([slot(MON, 'dinner', 'tacos', 'locked')]), {
      repos,
      calendar: false,
      groceries: { listId: 'groc', includeLocked: true },
    })
    expect(res.ok).toBe(true)
    expect((await repos.listItems.list('groc')).map((i) => i.text).sort()).toEqual(['2 cups rice', '8 tortillas'])
  })
})

describe('"Add week to shopping list" with repeats (section 9)', () => {
  it('includes occurrences, and leaves out skipped days and hidden categories', async () => {
    await tacosDaily({ end_date: TUE })
    const s = (await repos.mealSeries.listRange('h1', MON, SUN))[0]
    await repos.mealSeries.skipDay(s.id, TUE)
    await repos.mealSeries.create({ household_id: 'h1', meal_type: 'snack', dishes: [{ title: 'Soup', recipe_id: 'soup' }], recurrence: 'RRULE:FREQ=DAILY', start_date: MON })
    await setSettings({ meal_plan: { add_to_calendar: false, categories: { snack: { hidden: true } } } })
    const preview = await loadWeekGroceries({ repos, startDate: MON, endDate: SUN, listId: 'groc' })
    expect(preview.ok).toBe(true)
    if (!preview.ok) return
    expect(preview.rows.map((r) => r.text).sort()).toEqual(['2 cups rice', '8 tortillas'])
    // Monday only: Tuesday was skipped, and the snack repeat is hidden.
    expect(preview.mealCount).toBe(1)
  })
})

/** Day -> what the dinner slot shows: the meal's dishes, then each repeat. */
async function grid(from: string, to: string): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {}
  for (const m of await repos.meals.listRange('h1', from, to)) (out[m.date] ??= []).push(`MEAL:${dishesOf(m).map((d) => d.title).join('+')}`)
  for (const o of await repos.mealSeries.occurrences('h1', from, to)) (out[o.date] ??= []).push(`REP:${o.series.title}`)
  return out
}

describe('making a meal repeat again after a stop (#329 review, F1)', () => {
  const weeklyTue = 'RRULE:FREQ=WEEKLY;BYDAY=TU'

  it('a day Plan my week replaced keeps its meal only: the old lineage\'s skip carries over', async () => {
    const meal = await repos.meals.upsertSlot({ household_id: 'h1', date: TUE, meal_type: 'dinner', title: 'Tacos', recipe_id: 'tacos' })
    await runSeriesAction(repos.mealSeries, { kind: 'makeRepeat', mealId: meal.id, rule: weeklyTue, endDate: null })
    await applyMealPlan(plan([slot('2027-01-19', 'dinner', 'soup')]), { repos, calendar: false, replace: [{ date: '2027-01-19', slot: 'dinner' }] })
    await runSeriesAction(repos.mealSeries, { kind: 'stopFrom', seriesId: repeatSeriesId(meal.id), day: '2027-01-12' })
    expect(mealOwnRepeat(meal, await repos.mealSeries.lineage(repeatSeriesId(meal.id)))).toBeNull()
    await runSeriesAction(repos.mealSeries, { kind: 'makeRepeat', mealId: meal.id, rule: weeklyTue, endDate: null })
    const g = await grid(TUE, '2027-02-02')
    expect(g[TUE]).toEqual(['MEAL:Tacos'])
    expect(g['2027-01-12']).toEqual(['REP:Tacos'])
    expect(g['2027-01-19']).toEqual(['MEAL:Soup'])
    expect(g['2027-01-26']).toEqual(['REP:Tacos'])
  })

  it('a "this day only" meal held by a member it deletes, after the meal\'s own Stop, shows once', async () => {
    const meal = await repos.meals.upsertSlot({ household_id: 'h1', date: TUE, meal_type: 'dinner', title: 'Tacos', recipe_id: 'tacos' })
    const R = repeatSeriesId(meal.id)
    await runSeriesAction(repos.mealSeries, { kind: 'makeRepeat', mealId: meal.id, rule: weeklyTue, endDate: null })
    // A change from Jan 19 on: a member that holds the later skips.
    await runSeriesAction(repos.mealSeries, { kind: 'editFrom', seriesId: R, day: '2027-01-19', change: { dishes: [{ title: 'Tacos' }, { title: 'Rice' }] } })
    await runSeriesAction(repos.mealSeries, { kind: 'skipDay', seriesId: R, day: '2027-01-12' })
    await runSeriesAction(repos.mealSeries, { kind: 'editDay', seriesId: R, day: '2027-01-26', dishes: [{ title: 'Fish tacos' }] })
    // The meal's own Stop, then Make again: the member from Jan 19 is deleted.
    await runSeriesAction(repos.mealSeries, { kind: 'stopFrom', seriesId: R, day: WED })
    await runSeriesAction(repos.mealSeries, { kind: 'makeRepeat', mealId: meal.id, rule: weeklyTue, endDate: null })
    expect(await seriesCount()).toBe(1)
    const g = await grid(TUE, '2027-02-02')
    // The Stop dropped Jan 12's skip (a series keeps only the skips inside its days, spec 5.6), so the new repeat
    // shows that day; the emptied member's first day (Jan 19) is the new repeat's too.
    expect(g['2027-01-12']).toEqual(['REP:Tacos'])
    expect(g['2027-01-19']).toEqual(['REP:Tacos'])
    expect(g['2027-01-26']).toEqual(['MEAL:Fish tacos'])
    expect(g['2027-02-02']).toEqual(['REP:Tacos'])
    expect((await repos.mealSeries.get(R))!.skip_dates).toEqual([TUE, '2027-01-26'])
  })

  it('skips the old lineage still holds carry over when the repeat is made again', async () => {
    const meal = await repos.meals.upsertSlot({ household_id: 'h1', date: TUE, meal_type: 'dinner', title: 'Tacos', recipe_id: 'tacos' })
    const R = repeatSeriesId(meal.id)
    // A repeat that ends on Jan 12, and Jan 12 skipped: no later day, so the sheet offers Make again.
    await runSeriesAction(repos.mealSeries, { kind: 'makeRepeat', mealId: meal.id, rule: weeklyTue, endDate: '2027-01-12' })
    await runSeriesAction(repos.mealSeries, { kind: 'skipDay', seriesId: R, day: '2027-01-12' })
    expect(mealOwnRepeat(meal, await repos.mealSeries.lineage(R))).toBeNull()
    await runSeriesAction(repos.mealSeries, { kind: 'makeRepeat', mealId: meal.id, rule: weeklyTue, endDate: null })
    const g = await grid(TUE, '2027-01-26')
    expect(g['2027-01-12']).toBeUndefined()
    expect(g['2027-01-19']).toEqual(['REP:Tacos'])
  })

  it('make-repeat and the end it sets are one transaction: a refused end leaves no repeat', async () => {
    const meal = await repos.meals.upsertSlot({ household_id: 'h1', date: TUE, meal_type: 'dinner', title: 'Tacos', recipe_id: 'tacos' })
    await expect(
      repos.tx((r) => runSeriesAction(r.mealSeries, { kind: 'makeRepeat', mealId: meal.id, rule: weeklyTue, endDate: '2027-01-01' }))
    ).rejects.toThrow()
    expect(await seriesCount()).toBe(0)
  })
})

describe('a first make skips the meal day only (#329 review round 2, B1)', () => {
  it('a meal already planned on a later rule day shows with the repeat, and the repeat comes back when it goes', async () => {
    const meal = await repos.meals.upsertSlot({ household_id: 'h1', date: TUE, meal_type: 'dinner', title: 'Tacos', recipe_id: 'tacos' })
    const soup = await repos.meals.upsertSlot({ household_id: 'h1', date: '2027-01-19', meal_type: 'dinner', title: 'Soup', recipe_id: 'soup' })
    await runSeriesAction(repos.mealSeries, { kind: 'makeRepeat', mealId: meal.id, rule: 'RRULE:FREQ=WEEKLY;BYDAY=TU', endDate: null })
    expect((await repos.mealSeries.get(repeatSeriesId(meal.id)))!.skip_dates).toEqual([TUE])
    expect((await grid('2027-01-19', '2027-01-19'))['2027-01-19']).toEqual(['MEAL:Soup', 'REP:Tacos'])
    await repos.meals.remove(soup.id)
    expect((await grid('2027-01-19', '2027-01-19'))['2027-01-19']).toEqual(['REP:Tacos'])
  })

  it('on a rewrite, a meal for other members does not hide the repeat (N1)', async () => {
    await db.exec(`INSERT INTO members (id, household_id, name, role, color, sort_order) VALUES ('kid', 'h1', 'Kid', 'child', '#0f0', 1)`)
    const meal = await repos.meals.upsertSlot({ household_id: 'h1', date: TUE, meal_type: 'dinner', title: 'Tacos', recipe_id: 'tacos', member_ids: ['ann'] })
    const R = repeatSeriesId(meal.id)
    await runSeriesAction(repos.mealSeries, { kind: 'makeRepeat', mealId: meal.id, rule: 'RRULE:FREQ=WEEKLY;BYDAY=TU', endDate: null })
    await runSeriesAction(repos.mealSeries, { kind: 'stopFrom', seriesId: R, day: WED })
    await repos.meals.upsertSlot({ household_id: 'h1', date: '2027-01-12', meal_type: 'dinner', title: 'Soup', member_ids: ['kid'] })
    await repos.meals.upsertSlot({ household_id: 'h1', date: '2027-01-19', meal_type: 'dinner', title: 'Stew' })
    await runSeriesAction(repos.mealSeries, { kind: 'makeRepeat', mealId: meal.id, rule: 'RRULE:FREQ=WEEKLY;BYDAY=TU', endDate: null })
    // The Kid's soup leaves Ann's repeat on Jan 12; a meal for everyone on Jan 19 keeps that day skipped.
    expect((await repos.mealSeries.get(R))!.skip_dates).toEqual([TUE, '2027-01-19'])
  })
})

describe('Plan my week following its own earlier meal (#329 review, F4)', () => {
  it('writes the meal and leaves the repeats in the slot alone when no replace was chosen', async () => {
    const first = await applyMealPlan(plan([slot(WED, 'dinner', 'soup')]), { repos, calendar: false })
    expect(first.ok).toBe(true)
    const s = await repos.mealSeries.create({ household_id: 'h1', meal_type: 'dinner', dishes: [{ title: 'Salad' }], recurrence: 'RRULE:FREQ=DAILY', start_date: MON })
    const previous = plan([slot(WED, 'dinner', 'soup')])
    const res = await applyMealPlan(plan([slot(WED, 'dinner', 'tacos')]), { repos, calendar: false, previous })
    expect(res.ok && res.summary.slots[0].status).toBe('replaced')
    expect((await repos.mealSeries.get(s.id))!.skip_dates).toEqual([])
    expect((await grid(WED, WED))[WED]).toEqual(['MEAL:Tacos', 'REP:Salad'])
  })
})

describe('series through backup and restore', () => {
  it('a lineage with skips, a split and an emptied member restores with the same occurrences', async () => {
    const s = await tacosDaily({ member_ids: ['ann'] })
    await repos.mealSeries.skipDay(s.id, TUE)
    const split = (await repos.mealSeries.editFrom(s.id, '2027-01-08', { dishes: [{ title: 'Soup', recipe_id: 'soup' }] }))!
    await repos.mealSeries.stopFrom(split.id, '2027-01-09')
    const before = await days(MON, '2027-01-20')
    const rows = await db.all('SELECT * FROM meal_series ORDER BY id')

    const exported = await exportBackup(db)
    const other = openNodeDriver()
    try {
      await runMigrations(other)
      await importBackup(other, JSON.stringify(exported.backup))
      expect(await other.all('SELECT * FROM meal_series ORDER BY id')).toEqual(rows)
      const restored: Record<string, string[]> = {}
      for (const o of await createRepos(other).mealSeries.occurrences('h1', MON, '2027-01-20')) (restored[o.date] ??= []).push(o.series.id)
      expect(restored).toEqual(before)
    } finally {
      other.close()
    }
  })
})
