import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createParseCache } from '@skylite/shared'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'
import type { Repos } from '../db/repos/types'
import { effectiveStaples, resolveMealPlanSettings } from './settings'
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
    // Leave out stock, so the planner cannot pick Soup again and the replace is certain.
    let s = plannedState(d, initialState({ ...initialOptions(START, 'groc'), excludeIngredients: ['stock'] }))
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
    // Two kept meals (Chili, Leftovers) are skipped as locked; Thursday's opened Soup is replaced; the other four days are new.
    expect(res.summary.meals).toEqual({ created: 4, replaced: 1, unchanged: 0, skipped: 2 })
    const thuSlot = res.summary.slots.find((x) => x.date === '2026-12-10')!
    expect(thuSlot).toMatchObject({ status: 'replaced', previousTitle: 'Soup', previousRecipeId: 'soup' })
    expect(thuSlot.recipeId).not.toBe('soup')
    expect(titles.get('2026-12-10')).toBe(thuSlot.title)
    expect(titles.get('2026-12-10')).not.toBe('Soup')
    expect(formatSummary(res.summary).replaced).toEqual([`Thu 10 dinner: ${thuSlot.title} replaced Soup`])

    // what the preview promised is what was written
    const written = (await repos.listItems.list('groc')).map((i) => i.text).sort()
    expect(written).toEqual([...preview.additions].sort())
    const text = formatSummary(res.summary, 'Groceries')
    expect(text.groceries).toBe(`${written.length} ${written.length === 1 ? 'item' : 'items'} added to Groceries`)
  })

  it('keeps a meal the user cancelled replacing: the sheet opened again has no Replace left', async () => {
    await repos.meals.upsertSlot({ household_id: 'h1', date: '2026-12-10', meal_type: 'dinner', title: 'Soup', recipe_id: 'soup' })
    const d = await load()
    let s = plannedState(d, initialState({ ...initialOptions(START, 'groc'), excludeIngredients: ['stock'] }))
    s = reviewReducer(s, { type: 'toggleOpen', key: slotKey('2026-12-10', 'dinner') })
    s = plannedState(d, s)
    // cancel and reopen
    s = plannedState(d, reviewReducer(s, { type: 'open', startDate: START }))
    s = { ...s, options: { ...s.options, listId: 'groc', excludeIngredients: ['stock'] } }
    s = plannedState(d, s)
    const plan = assemblePlan(s, d)!
    const opts = buildApplyOptions(s, plan, d)
    expect(opts.replace).toBeUndefined()
    const res = await applyMealPlan(plan, { repos, ...opts })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.summary.meals).toMatchObject({ replaced: 0, skipped: 1 })
    const thu = (await repos.meals.listRange('h1', '2026-12-10', '2026-12-10'))[0]
    expect(thu).toMatchObject({ title: 'Soup', recipe_id: 'soup' })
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

  it('preview and apply agree on staples: settings staples plus pantry staples are skipped in both', async () => {
    await repos.households.patchSettings({ meal_plan: { staples: ['Flour'] } })
    await repos.pantry.upsert({ household_id: 'h1', name: 'beef', is_staple: true })
    // What the sheet's hook loads: the union of the settings list and the pantry's staples.
    const settings = resolveMealPlanSettings((await repos.households.get())!.settings)
    const pantryRows = await repos.pantry.list('h1')
    const pantryStaples = pantryRows.filter((p) => p.is_staple).map((p) => p.name)
    const d: ReviewData = {
      ...(await load()),
      pantry: pantryRows.map((p) => ({ name: p.name, expiresOn: p.expires_on })),
      staples: effectiveStaples(settings.staples, pantryStaples),
    }
    expect(d.staples).toEqual(['flour', 'beef'])
    const s = plannedState(d, initialState({ ...initialOptions(START, 'groc'), slots: ['dinner'] }))
    const list = (await repos.lists.get('groc'))!
    const preview = shoppingPreview(s, d, list, [])
    expect(preview.stapleCount).toBeGreaterThan(0)
    const plan = assemblePlan(s, d)!
    const res = await applyMealPlan(plan, { repos, ...buildApplyOptions(s, plan, d) })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const written = (await repos.listItems.list('groc')).map((i) => i.text).sort()
    expect(written).toEqual([...preview.additions].sort())
    expect(written.some((t) => /flour|beef/i.test(t))).toBe(false)
    expect(res.summary.groceries!.skipped.filter((x) => x.reason === 'staple')).toHaveLength(preview.stapleCount)
  })
})
