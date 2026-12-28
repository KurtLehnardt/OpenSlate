/**
 * Apply and the family's food settings (docs/specs/recipe-ideas.md 5.1): the plan was made from what was known when the
 * sheet was drawn, so each dish is checked against what is stored when it is written.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createParseCache, createSuggestCache, type PlannedSlot } from '@skylite/shared'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'
import type { Repos } from '../db/repos/types'
import { storedFoodRules } from '../recipe-ideas/food-check'
import { assemblePlan, buildApplyOptions, formatSummary, initialOptions, initialState, planWeek, reviewReducer, slotKey, type ReviewData, type ReviewState } from './review'

const engine = vi.hoisted(() => ({ broken: false }))
vi.mock('@skylite/shared', async (original) => {
  const shared = await original<typeof import('@skylite/shared')>()
  const suggestMeals: typeof shared.suggestMeals = (input, cache) =>
    shared.suggestMeals(engine.broken ? { ...input, get constraints(): never { throw new Error('engine') } } : input, cache)
  return { ...shared, suggestMeals }
})
vi.mock('react-native-get-random-values', () => ({}))
const { createRepos } = await import('../db/repos/index')
const { applyMealPlan, toPlannerRecipe } = await import('./apply')

const START = '2026-12-07' // a Monday
const MON = slotKey(START, 'dinner')
let db: ReturnType<typeof openNodeDriver>
let repos: Repos

beforeEach(async () => {
  engine.broken = false
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'America/New_York')`)
  repos = createRepos(db)
  for (let i = 0; i < 9; i++) {
    await repos.recipes.create({ id: `d${i}`, household_id: 'h1', title: `Dish ${i}`, ingredients: [{ item: `thing${i}`, quantity: '1', unit: 'cup' }], tags: [] })
  }
  await repos.lists.create({ id: 'groc', household_id: 'h1', name: 'Groceries', list_type: 'shopping' })
})
afterEach(() => db.close())

const settings = (value: unknown) => db.run('UPDATE households SET settings = ?', [JSON.stringify(value)])
const edit = (id: string, item: string) => repos.recipes.update(id, { ingredients: [{ item, quantity: '1', unit: 'cup' }] })
const meals = () => db.all<{ date: string; title: string }>('SELECT date, title FROM meals ORDER BY date')
const one = (recipeId: string, more: Partial<PlannedSlot> = {}) => ({
  slots: [{ date: START, slot: 'dinner' as const, recipeId, source: 'planned' as const, reasons: [], ...more }],
  shoppingList: [], warnings: [], excluded: [], seed: 1, plannerVersion: 1,
})

/** The sheet as it was drawn: a proposal on every day, and on Monday one that was chosen with Swap when `chosen` is true. */
async function sheet(chosen: boolean): Promise<{ s: ReviewState; d: ReviewData; monday: string }> {
  const household = (await repos.households.get())!
  const food = storedFoodRules(household.settings)
  const d: ReviewData = {
    recipes: (await repos.recipes.list('h1')).map(toPlannerRecipe),
    pantry: [], staples: [], existing: new Map(), householdSize: 2, today: START, parseCache: createParseCache(),
    ideaCache: { list: createSuggestCache(), row: createSuggestCache() }, dietaryRestrictions: food.dietaryRestrictions, food,
  }
  const first = initialState(initialOptions(START, 'groc'))
  let s = reviewReducer(first, { type: 'planned', plan: planWeek(first, d) })
  if (chosen) s = reviewReducer(s, { type: 'choose', key: MON, recipeId: d.recipes.find((r) => !s.plan!.slots.some((x) => x.recipeId === r.id))!.id })
  return { s, d, monday: s.plan!.slots[0].recipeId! }
}

async function apply({ s, d }: { s: ReviewState; d: ReviewData }) {
  const plan = assemblePlan(s, d)!
  const result = await applyMealPlan(plan, { repos, ...buildApplyOptions(s, plan, d) })
  if (!result.ok) throw new Error(result.error.message)
  return result.summary
}

describe.each([['a proposal', false], ['a dish chosen with Swap', true]])('%s', (_what, chosen) => {
  it.each([
    ['a food to leave out', { meal_plan: { exclude_ingredients: ['peanut'] } }],
    ['an allergy', { meal_preferences: { dietary_restrictions: ['nut-free'] } }],
  ])('is not written against %s that was stored just before Apply', async (_rule, value) => {
    const { monday } = await sheet(chosen)
    await edit(monday, 'peanuts')
    const shown = await sheet(chosen)
    expect(shown.monday).toBe(monday)
    await settings(value)
    const summary = await apply(shown)
    expect(summary.slots[0]).toMatchObject({ status: 'skipped', reason: 'unsuitable', recipeId: monday })
    expect((await meals()).map((m) => m.date)).toEqual(['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'])
    // Nothing else of it either: no event, and nothing to buy.
    expect(summary.events.created).toBe(6)
    expect(await db.all("SELECT 1 FROM list_items WHERE text LIKE '%peanut%'")).toEqual([])
    expect(formatSummary(summary).skipped).toEqual([`Mon 7 dinner: not added, does not fit your food settings any more (Dish ${monday.slice(1)})`])
  })

  it('is not written when it was edited to contain a food that is left out', async () => {
    await settings({ meal_plan: { exclude_ingredients: ['peanut'] } })
    const shown = await sheet(chosen)
    await edit(shown.monday, 'peanuts')
    expect((await apply(shown)).slots[0]).toMatchObject({ status: 'skipped', reason: 'unsuitable' })
    expect(await meals()).toHaveLength(6)
  })

  it('is not written when the check cannot be made, and the food settings are not blamed', async () => {
    const shown = await sheet(chosen)
    engine.broken = true
    const summary = await apply(shown)
    expect(summary.slots.map((x) => x.reason)).toEqual(Array(7).fill('unchecked'))
    expect(formatSummary(summary).skipped[0]).toContain('could not be checked against your food settings')
    expect(await meals()).toEqual([])
  })
})

describe('the check of Apply', () => {
  it('says so when a recipe is only for another meal now', async () => {
    await repos.recipes.update('d0', { tags: ['Breakfast'] })
    const result = await applyMealPlan(one('d0'), { repos })
    if (!result.ok) throw new Error('refused')
    expect(result.summary.skipped).toEqual([expect.objectContaining({ reason: 'other_meal', title: 'Dish 0' })])
    expect(formatSummary(result.summary).skipped).toEqual(['Mon 7 dinner: not added, is a recipe for another meal now (Dish 0)'])
    expect(await meals()).toEqual([])
  })

  it('leaves the meal and the repeat that a refused dish was to replace', async () => {
    await settings({ meal_plan: { exclude_ingredients: ['thing0'] } })
    await repos.meals.upsertSlot({ household_id: 'h1', date: START, meal_type: 'dinner', title: 'Soup' })
    const series = await repos.mealSeries.create({ household_id: 'h1', meal_type: 'dinner', dishes: [{ title: 'Pizza', recipe_id: null }], recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=MO', start_date: '2026-11-30', end_date: null })
    const result = await applyMealPlan(one('d0'), { repos, replace: true })
    expect(result).toMatchObject({ ok: true, summary: { meals: { replaced: 0, skipped: 1 } } })
    expect(await meals()).toEqual([{ date: START, title: 'Soup' }])
    expect((await repos.mealSeries.get(series.id))!.skip_dates).toEqual([])
  })

  it('does not touch a meal that is there already with the same recipe', async () => {
    await applyMealPlan(one('d0'), { repos })
    await settings({ meal_plan: { exclude_ingredients: ['thing0'] } })
    expect(await applyMealPlan(one('d0'), { repos })).toMatchObject({ ok: true, summary: { meals: { unchanged: 1 } } })
  })

  it('counts what the visit leaves out, and lets it change the stored diet and tags', async () => {
    const none = { includeTags: [], excludeTags: [], excludeIngredients: [], known: { includeTags: [], excludeTags: [] } }
    const outcome = async (food: typeof none | { [K in keyof typeof none]: unknown }) => {
      const result = await applyMealPlan(one('d0'), { repos, food: food as never })
      const status = result.ok ? (result.summary.slots[0].reason ?? result.summary.slots[0].status) : 'error'
      await db.exec('DELETE FROM meals')
      return status
    }
    expect(await outcome(none)).toBe('created')
    expect(await outcome({ ...none, excludeIngredients: ['thing0'] })).toBe('unsuitable')
    expect(await outcome({ ...none, includeTags: ['vegetarian'] })).toBe('unsuitable')

    // Turned off for this visit by somebody who saw it: allowed. Stored since the sheet last looked: refused.
    await settings({ meal_plan: { diet: ['vegetarian'] } })
    expect(await outcome({ ...none, known: { includeTags: ['vegetarian'], excludeTags: [] } })).toBe('created')
    expect(await outcome(none)).toBe('unsuitable')
    await repos.recipes.update('d0', { tags: ['Spicy'] })
    await settings({ meal_plan: { exclude_tags: ['spicy'] } })
    expect(await outcome({ ...none, known: { includeTags: [], excludeTags: ['spicy'] } })).toBe('created')
    expect(await outcome(none)).toBe('unsuitable')
    // A food to leave out is never the visit's to change.
    await settings({ meal_plan: { exclude_ingredients: ['thing0'] } })
    expect(await outcome(none)).toBe('unsuitable')
  })
})
