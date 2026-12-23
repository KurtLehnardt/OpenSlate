/**
 * Several dishes per meal (meal planner depth P4, issue #308): what the meal
 * sheet, the picker's add mode, Plan my week and "Add week to shopping list"
 * do with a meal's extra dishes, on a real migrated database
 * (docs/specs/meal-planner-depth.md 8, 9, 10.2).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createParseCache, PLANNER_VERSION, type MealPlan, type PlannedSlot, type PlanSlot, type PlannerRecipe } from '@skylite/shared'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'
import type { Repos } from '../db/repos/types'
import { dishesOf, linkedRecipeIds } from '../meal-dishes'
import { LAST_DISH_MESSAGE, runDishChange } from '../meal-dish-change'
import {
  existingMealOf,
  fixedMeals,
  initialOptions,
  initialState,
  planWeek,
  planWeekInput,
  reviewReducer,
  shoppingPreview,
  sideDishes,
  slotKey,
  type ExistingMeal,
  type ReviewData,
  type ReviewState,
} from './review'

// lib/utils imports the React Native polyfill (Flow source); Node has crypto already.
vi.mock('react-native-get-random-values', () => ({}))
const { createRepos } = await import('../db/repos/index')
const { applyMealPlan } = await import('./apply')
const { loadWeekGroceries } = await import('./week-groceries')

let db: ReturnType<typeof openNodeDriver>
let repos: Repos

const ing = (...lines: string[]) => lines.map((item) => ({ item, quantity: '', unit: '' }))
const slot = (date: string, s: PlanSlot, recipeId: string | null, source: PlannedSlot['source'] = 'planned'): PlannedSlot => ({
  date,
  slot: s,
  recipeId,
  source,
  reasons: [],
})
const plan = (slots: PlannedSlot[]): MealPlan => ({ slots, shoppingList: [], warnings: [], excluded: [], seed: 's1', plannerVersion: PLANNER_VERSION })

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'America/New_York')`)
  repos = createRepos(db)
  await repos.recipes.create({ id: 'pasta', household_id: 'h1', title: 'Pasta', ingredients: ing('3 eggs') })
  await repos.recipes.create({ id: 'stew', household_id: 'h1', title: 'Stew', ingredients: ing('1 lb beef') })
  await repos.recipes.create({ id: 'rice', household_id: 'h1', title: 'Rice', ingredients: ing('2 cups rice') })
  await repos.recipes.create({ id: 'slaw', household_id: 'h1', title: 'Slaw', ingredients: ing('1 cabbage') })
  await repos.lists.create({ id: 'groc', household_id: 'h1', name: 'Groceries', list_type: 'shopping' })
})
afterEach(() => db.close())

const itemTexts = async () => (await repos.listItems.list('groc')).map((i) => i.text).sort()
const eventTitles = async () => (await db.all<{ title: string }>('SELECT title FROM events ORDER BY title')).map((e) => e.title)
const handPlanned = (date: string, title: string, recipeId: string | null = null) =>
  repos.meals.upsertSlot({ household_id: 'h1', date, meal_type: 'dinner', title, recipe_id: recipeId })

describe('the meal sheet and the picker in add mode', () => {
  it('a slot holds more than one dish: adding a second dish keeps the first', async () => {
    const meal = await handPlanned('2026-12-07', 'Pasta', 'pasta')
    const after = await repos.meals.addDish(meal.id, { title: 'Rice', recipe_id: 'rice' })
    expect(dishesOf(after!).map((d) => [d.title, d.recipe_id])).toEqual([
      ['Pasta', 'pasta'],
      ['Rice', 'rice'],
    ])
    expect(after!.id).toBe(meal.id)
  })

  it('a typed meal can now be renamed and removed', async () => {
    const meal = await handPlanned('2026-12-07', 'Takeout')
    const renamed = await repos.meals.renameDish(meal.id, meal.id, '  Pizza night ')
    expect(renamed!.title).toBe('Pizza night')
    expect(await repos.meals.removeDish(meal.id, meal.id)).toBeNull()
    expect(await repos.meals.listRange('h1', '2026-12-07', '2026-12-07')).toEqual([])
  })

  it('the linked event lists the dishes and is retitled; a meal planned by hand gets no event', async () => {
    // Plan my week with "Add to calendar" makes the linked event.
    await applyMealPlan(plan([slot('2026-12-07', 'dinner', 'pasta')]), { repos })
    const [planned] = await repos.meals.listRange('h1', '2026-12-07', '2026-12-07')
    expect(await eventTitles()).toEqual(['Pasta'])
    await repos.meals.addDish(planned.id, { title: 'Rice', recipe_id: 'rice' })
    expect(await eventTitles()).toEqual(['Pasta, Rice'])

    // Planned with the picker: dishes added and renamed, never an event.
    const byHand = await handPlanned('2026-12-08', 'Stew', 'stew')
    await repos.meals.addDish(byHand.id, { title: 'Slaw', recipe_id: 'slaw' })
    await repos.meals.renameDish(byHand.id, byHand.id, 'Beef stew')
    expect(await eventTitles()).toEqual(['Pasta, Rice'])
  })
})

describe('removing a dish from the sheet (runDishChange)', () => {
  it('refuses an unconfirmed removal of what is now the last dish, and removes it once confirmed', async () => {
    const meal = await handPlanned('2026-12-07', 'Tacos')
    const two = await repos.meals.addDish(meal.id, { title: 'Rice' })
    const rice = dishesOf(two!)[1].id
    // The sheet showed two dishes, so it did not ask: Rice goes.
    expect(dishesOf((await runDishChange(repos.meals, { kind: 'remove', mealId: meal.id, dishId: rice, confirmedLast: false }))!)).toHaveLength(1)
    // A second tap on the stale list: Tacos is now the last dish, and nobody confirmed removing the meal.
    await expect(runDishChange(repos.meals, { kind: 'remove', mealId: meal.id, dishId: meal.id, confirmedLast: false })).rejects.toThrow(LAST_DISH_MESSAGE)
    expect(await repos.meals.get(meal.id)).not.toBeNull()
    expect(await runDishChange(repos.meals, { kind: 'remove', mealId: meal.id, dishId: meal.id, confirmedLast: true })).toBeNull()
    expect(await repos.meals.get(meal.id)).toBeNull()
  })

  it('passes add, rename and reorder to the repository', async () => {
    const meal = await handPlanned('2026-12-07', 'Tacos')
    const added = await runDishChange(repos.meals, { kind: 'add', mealId: meal.id, title: 'Rice', recipeId: 'rice' })
    const rice = dishesOf(added!)[1].id
    await runDishChange(repos.meals, { kind: 'rename', mealId: meal.id, dishId: rice, title: 'Brown rice' })
    const after = await runDishChange(repos.meals, { kind: 'reorder', mealId: meal.id, orderedIds: [rice, meal.id] })
    expect(dishesOf(after!).map((d) => [d.id, d.title, d.recipe_id])).toEqual([
      [rice, 'Brown rice', 'rice'],
      [meal.id, 'Tacos', null],
    ])
  })
})

describe('Plan my week', () => {
  it('replace clears the extra dishes and keeps the slot', async () => {
    const meal = await handPlanned('2026-12-07', 'Takeout')
    await repos.meals.addDish(meal.id, { title: 'Rice', recipe_id: 'rice' })
    const res = await applyMealPlan(plan([slot('2026-12-07', 'dinner', 'stew')]), { repos, replace: true, calendar: false })
    expect(res).toMatchObject({ ok: true, summary: { meals: { replaced: 1 } } })
    const after = (await repos.meals.get(meal.id))!
    expect(dishesOf(after).map((d) => [d.title, d.recipe_id])).toEqual([['Stew', 'stew']])
    expect(after.first_dish_id).toBeNull()
  })

  it('a meal whose first dish is the planned recipe is unchanged, extra dishes and all', async () => {
    const meal = await handPlanned('2026-12-07', 'Pasta', 'pasta')
    await repos.meals.addDish(meal.id, { title: 'Rice', recipe_id: 'rice' })
    const res = await applyMealPlan(plan([slot('2026-12-07', 'dinner', 'pasta')]), { repos, replace: true, calendar: false })
    expect(res).toMatchObject({ ok: true, summary: { meals: { unchanged: 1, replaced: 0 } } })
    expect(dishesOf((await repos.meals.get(meal.id))!).map((d) => d.title)).toEqual(['Pasta', 'Rice'])
  })

  it('"include existing meals" buys every linked dish of locked and unchanged meals', async () => {
    const locked = await handPlanned('2026-12-07', 'Takeout')
    await repos.meals.addDish(locked.id, { title: 'Slaw', recipe_id: 'slaw' })
    const same = await handPlanned('2026-12-08', 'Pasta', 'pasta')
    await repos.meals.addDish(same.id, { title: 'Rice', recipe_id: 'rice' })
    const p = plan([slot('2026-12-07', 'dinner', null, 'locked'), slot('2026-12-08', 'dinner', 'pasta'), slot('2026-12-09', 'dinner', 'stew')])

    await applyMealPlan(p, { repos, calendar: false, groceries: { listId: 'groc' } })
    expect(await itemTexts()).toEqual(['1 lb beef'])

    await applyMealPlan(p, { repos, calendar: false, groceries: { listId: 'groc', includeLocked: true, includeUnchanged: true } })
    expect(await itemTexts()).toEqual(['1 cabbage', '1 lb beef', '2 cups rice', '3 eggs'])
  })
})

describe('Add week to shopping list', () => {
  it("includes extra dishes' recipes, and a typed dish adds nothing", async () => {
    const meal = await handPlanned('2026-12-07', 'Takeout')
    await repos.meals.addDish(meal.id, { title: 'Rice', recipe_id: 'rice' })
    await repos.meals.addDish(meal.id, { title: 'Salsa' })
    const pasta = await handPlanned('2026-12-08', 'Pasta', 'pasta')
    await repos.meals.addDish(pasta.id, { title: 'Slaw', recipe_id: 'slaw' })
    const preview = await loadWeekGroceries({ repos, startDate: '2026-12-07', endDate: '2026-12-13', listId: 'groc' })
    expect(preview.ok).toBe(true)
    if (!preview.ok) return
    expect(preview.rows.map((r) => r.text).sort()).toEqual(['1 cabbage', '2 cups rice', '3 eggs'])
    expect(preview.mealCount).toBe(2)
    expect(preview.recipeCount).toBe(3)
  })
})

describe('the planner sees every linked dish', () => {
  const START = '2026-12-07' // a Monday
  const recipe = (id: string, title: string, ingredients: string[]): PlannerRecipe => ({ id, title, ingredients, tags: [] })
  const RECIPES: PlannerRecipe[] = [
    recipe('pasta', 'Pasta', ['3 eggs']),
    recipe('stew', 'Stew', ['1 lb beef']),
    recipe('rice', 'Rice', ['2 cups rice']),
    recipe('slaw', 'Slaw', ['1 cabbage']),
    recipe('soup', 'Soup', ['4 cups stock']),
    recipe('tacos', 'Tacos', ['8 tortillas']),
    recipe('curry', 'Curry', ['1 can coconut milk']),
    recipe('salad', 'Salad', ['1 head lettuce']),
  ]
  const monday = (linked?: string[]): ExistingMeal => ({ id: 'm1', recipeId: 'pasta', title: 'Pasta', linkedRecipeIds: linked })
  const data = (existing: ExistingMeal): ReviewData => ({
    recipes: RECIPES,
    pantry: [],
    staples: [],
    existing: new Map([[slotKey(START, 'dinner'), existing]]),
    householdSize: 2,
    noRepeatDays: 7,
    parseCache: createParseCache(),
  })
  const stateWithSeed = (seed: number): ReviewState => ({ ...initialState({ ...initialOptions(START, 'groc'), slots: ['dinner'] }), seed })
  const proposed = (d: ReviewData, seed: number) =>
    planWeek(stateWithSeed(seed), d)
      .slots.filter((s) => s.source === 'planned')
      .map((s) => s.recipeId)

  it('the first linked dish is the slot\'s recipe; the others count as eaten that day', () => {
    const d = data(monday(['pasta', 'rice', 'slaw']))
    const state = stateWithSeed(1)
    expect(fixedMeals(state, d)).toEqual([{ date: START, slot: 'dinner', recipeId: 'pasta' }])
    expect(sideDishes(state, d)).toEqual([
      { date: START, recipeId: 'rice' },
      { date: START, recipeId: 'slaw' },
    ])
    expect(planWeekInput(state, d).constraints?.recentlyEaten).toEqual(sideDishes(state, d))
  })

  it('a side planned on Monday is not proposed on Tuesday within the no-repeat window', () => {
    const seeds = [1, 2, 3, 4, 5, 6, 7, 8]
    // Without the side, rice is proposed in some week; with it, never.
    expect(seeds.some((seed) => proposed(data(monday(['pasta'])), seed).includes('rice'))).toBe(true)
    for (const seed of seeds) expect(proposed(data(monday(['pasta', 'rice'])), seed)).not.toContain('rice')
  })

  it("the review's shopping preview buys an existing meal's extra dishes only with \"include existing meals\"", () => {
    const d = data(monday(['pasta', 'rice']))
    const base = stateWithSeed(1)
    const withPlan = (includeExisting: boolean) => {
      const s = { ...base, options: { ...base.options, includeExisting } }
      return reviewReducer(s, { type: 'planned', plan: planWeek(s, d) })
    }
    const list = { id: 'groc', list_type: 'shopping' }
    expect(shoppingPreview(withPlan(false), d, list, []).additions).not.toContain('2 cups rice')
    expect(shoppingPreview(withPlan(true), d, list, []).additions).toEqual(expect.arrayContaining(['2 cups rice', '3 eggs']))
  })

  it('a slot opened for Replace no longer counts its extra dishes, since the replace clears them', () => {
    const d = data(monday(['pasta', 'rice']))
    expect(sideDishes(stateWithSeed(1), d)).toEqual([{ date: START, recipeId: 'rice' }])
    const opened = reviewReducer(stateWithSeed(1), { type: 'toggleOpen', key: slotKey(START, 'dinner') })
    expect(sideDishes(opened, d)).toEqual([])
  })

  it('the review names every dish of an existing meal, so a Replace shows what it drops', async () => {
    const meal = await handPlanned('2026-12-07', 'Tacos', 'pasta')
    await repos.meals.addDish(meal.id, { title: 'Rice', recipe_id: 'rice' })
    const after = await repos.meals.addDish(meal.id, { title: 'Beans' })
    expect(existingMealOf(after!)).toEqual({ id: meal.id, recipeId: 'pasta', title: 'Tacos, Rice and Beans', linkedRecipeIds: ['pasta', 'rice'] })
    expect(existingMealOf(meal).title).toBe('Tacos')
  })

  it('linkedRecipeIds lists every linked dish of a meal in order', async () => {
    const meal = await handPlanned('2026-12-07', 'Takeout')
    await repos.meals.addDish(meal.id, { title: 'Rice', recipe_id: 'rice' })
    await repos.meals.addDish(meal.id, { title: 'Salsa' })
    const after = await repos.meals.addDish(meal.id, { title: 'Slaw', recipe_id: 'slaw' })
    expect(linkedRecipeIds(after!)).toEqual(['rice', 'slaw'])
  })
})
