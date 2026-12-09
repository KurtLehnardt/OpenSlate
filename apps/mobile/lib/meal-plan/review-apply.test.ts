import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createParseCache } from '@skylite/shared'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'
import type { Repos } from '../db/repos/types'
import {
  assemblePlan,
  buildApplyOptions,
  formatSummary,
  initialOptions,
  initialState,
  planWeek,
  reviewReducer,
  shoppingPreview,
  slotKey,
  type ExistingMeal,
  type ReviewData,
  type ReviewState,
} from './review'

// lib/utils imports the React Native polyfill (Flow source); Node has crypto already.
vi.mock('react-native-get-random-values', () => ({}))
const { createRepos } = await import('../db/repos/index')
const { applyMealPlan, toPlannerRecipe } = await import('./apply')

let db: ReturnType<typeof openNodeDriver>
let repos: Repos
const START = '2026-12-07'
const ing = (...lines: string[]) => lines.map((item) => ({ item, quantity: '', unit: '' }))

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'America/New_York')`)
  repos = createRepos(db)
  for (const [id, title, lines] of [
    ['pasta', 'Pasta', ['2 cups flour', '3 eggs']],
    ['curry', 'Curry', ['1 can coconut milk', '2 cups rice']],
    ['tacos', 'Tacos', ['8 tortillas', '1 lb beef']],
    ['soup', 'Soup', ['4 cups stock']],
    ['chili', 'Chili', ['2 cans chili beans']],
    ['salad', 'Salad', ['1 head lettuce']],
    ['stew', 'Stew', ['1 lb lamb']],
    ['rice', 'Rice bowl', ['1 cup rice']],
  ] as [string, string, string[]][]) {
    await repos.recipes.create({ id, household_id: 'h1', title, ingredients: ing(...lines) })
  }
  await repos.lists.create({ id: 'groc', household_id: 'h1', name: 'Groceries', list_type: 'shopping' })
})
afterEach(() => db.close())

async function load(): Promise<ReviewData> {
  const recipes = (await repos.recipes.list('h1')).map(toPlannerRecipe)
  const existing = new Map<string, ExistingMeal>()
  for (const m of await repos.meals.listRange('h1', START, '2026-12-13')) {
    existing.set(slotKey(m.date, m.meal_type), { id: m.id, recipeId: m.recipe_id, title: m.title })
  }
  return { recipes, pantry: [], staples: [], existing, householdSize: 2, parseCache: createParseCache() }
}

const plannedState = (d: ReviewData, s: ReviewState): ReviewState => reviewReducer(s, { type: 'planned', plan: planWeek(s, d) })

describe('the sheet and applyMealPlan together', () => {
  it('keeps existing meals, replaces opened ones, and the preview matches what lands on the list', async () => {
    await repos.meals.upsertSlot({ household_id: 'h1', date: '2026-12-08', meal_type: 'dinner', title: 'Chili', recipe_id: 'chili' })
    await repos.meals.upsertSlot({ household_id: 'h1', date: '2026-12-09', meal_type: 'dinner', title: 'Leftovers', recipe_id: null })
    await repos.meals.upsertSlot({ household_id: 'h1', date: '2026-12-10', meal_type: 'dinner', title: 'Soup', recipe_id: 'soup' })
    const d = await load()
    let s = plannedState(d, initialState(initialOptions(START, 'groc')))
    // open Thursday's soup so the plan may replace it
    const thu = slotKey('2026-12-10', 'dinner')
    s = reviewReducer(s, { type: 'toggleOpen', key: thu })
    s = plannedState(d, s)

    const list = await repos.lists.get('groc')
    const preview = shoppingPreview(s, d, list, [])
    const plan = assemblePlan(s, d)!
    const res = await applyMealPlan(plan, { repos, ...buildApplyOptions(s, plan, d) })
    expect(res.ok).toBe(true)
    if (!res.ok) return

    const titles = new Map((await repos.meals.listRange('h1', START, '2026-12-13')).map((m) => [m.date, m.title]))
    expect(titles.get('2026-12-08')).toBe('Chili')
    expect(titles.get('2026-12-09')).toBe('Leftovers')
    expect(titles.size).toBe(7)
    expect(res.summary.meals.skipped).toBe(2) // the two kept meals are locked in the assembled plan
    // the thursday slot was opened: it is replaced or, when the plan picks soup again, unchanged
    const thuSlot = res.summary.slots.find((x) => x.date === '2026-12-10')!
    expect(['replaced', 'unchanged']).toContain(thuSlot.status)
    if (thuSlot.status === 'replaced') expect(thuSlot.previousTitle).toBe('Soup')

    // what the preview promised is what was written
    const written = (await repos.listItems.list('groc')).map((i) => i.text).sort()
    expect(written).toEqual([...preview.additions].sort())
    const text = formatSummary(res.summary, 'Groceries')
    expect(text.groceries).toBe(`${written.length} ${written.length === 1 ? 'item' : 'items'} added to Groceries`)
  })

  it('never writes a skipped slot and writes pinned proposals', async () => {
    const d = await load()
    let s = plannedState(d, initialState(initialOptions(START, 'groc')))
    const mon = slotKey('2026-12-07', 'dinner')
    const tue = slotKey('2026-12-08', 'dinner')
    s = reviewReducer(s, { type: 'toggleLock', key: mon })
    s = reviewReducer(s, { type: 'toggleSkip', key: tue })
    s = plannedState(d, s)
    const pinnedRecipe = s.plan!.slots[0].recipeId
    const plan = assemblePlan(s, d)!
    const res = await applyMealPlan(plan, { repos, ...buildApplyOptions(s, plan, d) })
    expect(res.ok).toBe(true)
    const meals = await repos.meals.listRange('h1', START, '2026-12-13')
    expect(meals.find((m) => m.date === '2026-12-07')?.recipe_id).toBe(pinnedRecipe)
    expect(meals.find((m) => m.date === '2026-12-08')).toBeUndefined()
    expect(meals).toHaveLength(6)
  })

  it('returns a typed error and writes nothing for a list that is not a shopping list', async () => {
    await repos.lists.create({ id: 'todo', household_id: 'h1', name: 'Chores', list_type: 'todo' })
    const d = await load()
    const s = plannedState(d, initialState(initialOptions(START, 'todo')))
    const plan = assemblePlan(s, d)!
    const res = await applyMealPlan(plan, { repos, ...buildApplyOptions(s, plan, d) })
    expect(res).toMatchObject({ ok: false, error: { code: 'list_not_shopping' } })
    expect(await repos.meals.listRange('h1', START, '2026-12-13')).toHaveLength(0)
  })
})
