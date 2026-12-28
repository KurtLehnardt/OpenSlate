import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'

const engine = vi.hoisted(() => ({ broken: false }))
vi.mock('@skylite/shared', async (original) => {
  const shared = await original<typeof import('@skylite/shared')>()
  const suggestMeals: typeof shared.suggestMeals = (input) =>
    shared.suggestMeals(engine.broken ? { ...input, get constraints(): never { throw new Error('engine') } } : input)
  return { ...shared, suggestMeals }
})
vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => {}, getItemAsync: async () => null, setItemAsync: async () => {} }))

const { createRepos } = await import('../db/repos')
const { completeOnboarding } = await import('../onboarding/setup')
const { planIdea, undoPlanIdea } = await import('./plan-idea')

const DAY = '2026-12-01'
let db: ReturnType<typeof openNodeDriver>
let repos: ReturnType<typeof createRepos>
let household_id: string
let recipeId: string

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  repos = createRepos(db)
  await completeOnboarding(repos, db, { householdName: 'Home', timezone: 'UTC', members: [{ name: 'Admin', color: '#4F46E5', role: 'admin' }] }, 'shared')
  household_id = (await repos.households.get())!.id
  recipeId = (await repos.recipes.create({
    household_id, title: 'Satay', description: null, ingredients: [{ item: 'peanut butter', quantity: '1', unit: 'cup' }], instructions: [], tags: [], source: 'manual',
  })).id
})
afterEach(() => db.close())

const plan = () => planIdea(repos, { recipeId, date: DAY, today: DAY })
const dinners = () => db.all<{ title: string; recipe_id: string | null }>("SELECT title, recipe_id FROM meals WHERE meal_type = 'dinner'")
const settings = (value: unknown) => db.run('UPDATE households SET settings = ?', [JSON.stringify(value)])

describe('planIdea', () => {
  it('writes the dinner, once for two taps at the same moment', async () => {
    const results = await Promise.all([plan(), plan()])
    expect(results.map((r) => r.outcome)).toEqual(['planned', 'taken'])
    expect(await dinners()).toEqual([{ title: 'Satay', recipe_id: recipeId }])
  })

  it('leaves a dinner that is there, and a repeating one that falls on the day', async () => {
    const { id } = await repos.meals.upsertSlot({ household_id, date: DAY, meal_type: 'dinner', title: 'Soup' })
    expect(await plan()).toEqual({ outcome: 'taken' })
    expect(await dinners()).toEqual([{ title: 'Soup', recipe_id: null }])
    await repos.meals.remove(id)
    await repos.mealSeries.create({ household_id, meal_type: 'dinner', dishes: [{ title: 'Pizza', recipe_id: null }], recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU', start_date: '2026-11-03', end_date: null })
    expect(await plan()).toEqual({ outcome: 'taken' })
    expect(await dinners()).toEqual([])
  })

  it('is not stopped by a lunch, or by a dinner that repeats on another day', async () => {
    await repos.meals.upsertSlot({ household_id, date: DAY, meal_type: 'lunch', title: 'Soup' })
    await repos.mealSeries.create({ household_id, meal_type: 'dinner', dishes: [{ title: 'Pizza', recipe_id: null }], recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=FR', start_date: '2026-11-06', end_date: null })
    expect((await plan()).outcome).toBe('planned')
  })

  it.each([
    ['an allergy', { meal_preferences: { dietary_restrictions: ['nut-free'] } }],
    ['an ingredient to leave out', { meal_plan: { exclude_ingredients: ['peanut'] } }],
    ['a diet the recipe has no tag for', { meal_plan: { diet: ['vegetarian'] } }],
  ])('plans nothing against %s that was set since', async (_what, value) => {
    await settings(value)
    expect(await plan()).toEqual({ outcome: 'unsuitable' })
    expect(await dinners()).toEqual([])
  })

  it('plans nothing for a day that is over, and does not blame the food settings', async () => {
    expect(await planIdea(repos, { recipeId, date: DAY, today: '2026-12-02' })).toEqual({ outcome: 'over' })
    expect(await dinners()).toEqual([])
  })

  it('plans nothing for a recipe that is a dessert now, and does not blame the food settings', async () => {
    await repos.recipes.update(recipeId, { tags: ['Dessert'] })
    expect(await plan()).toEqual({ outcome: 'other_meal' })
    expect(await dinners()).toEqual([])
    // An allergy comes first.
    await settings({ meal_preferences: { dietary_restrictions: ['nut-free'] } })
    expect(await plan()).toEqual({ outcome: 'unsuitable' })
  })

  it('plans nothing when the check itself cannot be made, and says so by an error', async () => {
    const broken = createRepos(db)
    broken.tx = ((fn: (r: typeof repos) => Promise<unknown>) =>
      repos.tx((r) => fn({ meals: r.meals, mealSeries: r.mealSeries, households: r.households, recipes: { get: async (id: string) => ({ ...(await r.recipes.get(id))!, get tags(): string[] { throw new Error('unreadable') } }) } } as never))) as never
    await expect(planIdea(broken, { recipeId, date: DAY, today: DAY })).rejects.toThrow('unreadable')
    expect(await dinners()).toEqual([])
  })

  it('plans nothing when the engine fails, and does not blame the food settings', async () => {
    engine.broken = true
    try {
      await expect(plan()).rejects.toThrow('could not be checked: engine')
    } finally {
      engine.broken = false
    }
    expect(await dinners()).toEqual([])
  })

  it('says when the recipe is gone', async () => {
    await repos.recipes.remove(recipeId)
    expect(await plan()).toEqual({ outcome: 'gone' })
  })
})

describe('undoPlanIdea', () => {
  const planned = async () => {
    const result = await plan()
    if (result.outcome !== 'planned') throw new Error(result.outcome)
    return result.meal
  }

  it('takes the dinner away', async () => {
    expect(await undoPlanIdea(repos, await planned())).toBe(true)
    expect(await dinners()).toEqual([])
  })

  it('leaves a dinner that somebody changed, and says no when it is gone', async () => {
    const meal = await planned()
    await repos.meals.upsertSlot({ household_id, date: DAY, meal_type: 'dinner', title: 'Soup' })
    expect(await undoPlanIdea(repos, meal)).toBe(false)
    expect(await dinners()).toEqual([{ title: 'Soup', recipe_id: null }])
    await repos.meals.remove(meal.id)
    expect(await undoPlanIdea(repos, meal)).toBe(false)
  })

  it.each([
    ['a side dish', () => ({ extra_dishes: JSON.stringify([{ id: 'x', title: 'Salad', recipe_id: null }]) })],
    ['the people who eat', async () => ({ member_ids: JSON.stringify([(await repos.members.list(household_id))[0]!.id]) })],
    ['the recipe', () => ({ recipe_id: null })],
    ['the day', () => ({ date: '2026-12-03' })],
    ['the meal', () => ({ meal_type: 'lunch' })],
    ['the title', () => ({ title: 'Satay, mild' })],
  ])('leaves it when only %s was changed', async (_what, change) => {
    const meal = await planned()
    const [[column, value]] = Object.entries(await change())
    await db.run(`UPDATE meals SET ${column} = ? WHERE id = ?`, [value as string | null, meal.id])
    expect(await undoPlanIdea(repos, meal)).toBe(false)
    expect(await repos.meals.get(meal.id)).not.toBeNull()
  })
})
