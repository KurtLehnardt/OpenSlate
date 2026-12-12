import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'
import type { Repos } from '../db/repos/types'
import type { PlannerRecipe } from '@skylite/shared'
import { buildWeekGroceries, type WeekGroceriesInput, type WeekRow } from './week-groceries'

// lib/utils imports the React Native polyfill (Flow source); Node has crypto already.
vi.mock('react-native-get-random-values', () => ({}))
const { createRepos } = await import('../db/repos/index')
const { addWeekToList, loadWeekGroceries, undoWeekToList, weekSummary } = await import('./week-groceries')

const recipe = (id: string, ...ingredients: string[]): PlannerRecipe => ({ id, title: id, ingredients, tags: [] })
const shopping = { id: 'groc', list_type: 'shopping' }
const build = (over: Partial<WeekGroceriesInput>) =>
  buildWeekGroceries({ meals: [], pantry: [], list: shopping, items: [], ...over })
const rowsOf = (over: Partial<WeekGroceriesInput>) => {
  const r = build(over)
  if (!r.ok) throw new Error(r.error.message)
  return r
}
const texts = (rows: WeekRow[]) => rows.map((r) => `${r.kind}:${r.text}`)

describe('aggregation', () => {
  it('adds the same unit across recipes', () => {
    const r = rowsOf({ meals: [{ recipe: recipe('a', '2 cups flour') }, { recipe: recipe('b', '1 cup flour') }] })
    expect(texts(r.rows)).toEqual(['add:3 cups flour'])
  })

  it('converts compatible units into the larger one', () => {
    const r = rowsOf({ meals: [{ recipe: recipe('a', '1 cup flour') }, { recipe: recipe('b', '2 tbsp flour') }] })
    expect(texts(r.rows)).toEqual(['add:1 1/8 cups flour'])
    const w = rowsOf({ meals: [{ recipe: recipe('a', '500 g rice') }, { recipe: recipe('b', '1 kg rice') }] })
    expect(texts(w.rows)).toEqual(['add:1.5 kg rice'])
  })

  it('keeps incompatible units as separate lines', () => {
    const r = rowsOf({ meals: [{ recipe: recipe('a', '1 cup rice') }, { recipe: recipe('b', '1 package rice') }] })
    expect(r.rows).toHaveLength(2)
    expect(r.rows.map((x) => x.key)).toEqual(['rice', 'rice'])
    expect(texts(r.rows).sort()).toEqual(['add:1 cup rice', 'add:1 package rice'])
  })

  it('merges the same ingredient written differently', () => {
    const r = rowsOf({
      meals: [{ recipe: recipe('a', 'Eggs', '2 large eggs') }, { recipe: recipe('b', '1 egg, beaten') }, { recipe: recipe('c', '1 cup Flour, sifted') }],
    })
    expect(r.rows.filter((x) => x.key === 'egg')).toHaveLength(1)
    expect(texts(r.rows)).toContain('add:3 eggs')
    expect(texts(r.rows)).toContain('add:1 cup flour')
  })

  it('counts a recipe once per planned meal', () => {
    const r = rowsOf({ meals: [{ recipe: recipe('a', '2 cups flour'), date: '2026-12-07' }, { recipe: recipe('a', '2 cups flour'), date: '2026-12-09' }] })
    expect(texts(r.rows)).toEqual(['add:4 cups flour'])
  })

  it('reports lines that are not ingredients and does not add them', () => {
    const r = rowsOf({ meals: [{ recipe: recipe('a', '1 head lettuce', 'For the dressing:', '!!!') }] })
    expect(texts(r.rows)).toEqual(['add:1 head lettuce'])
    expect(r.headings).toHaveLength(1)
    expect(r.unparseable).toHaveLength(1)
  })

  it('an empty week gives no rows', () => {
    const r = rowsOf({})
    expect(r).toMatchObject({ ok: true, rows: [], pantrySkipped: 0, stapleSkipped: 0, onListSkipped: 0 })
  })

  it('a list that is not a shopping list is an error', () => {
    const r = build({ list: { id: 'todo', list_type: 'todo' }, meals: [{ recipe: recipe('a', '1 egg') }] })
    expect(r).toMatchObject({ ok: false, error: { code: 'list_not_shopping' } })
    expect(build({ list: null })).toMatchObject({ ok: false, error: { code: 'list_missing' } })
  })
})

describe('pantry and staples', () => {
  const meals = [{ recipe: recipe('a', '2 cups flour', '3 eggs', '1 lb beef') }]

  it('subtracts what the pantry has and counts it', () => {
    const r = rowsOf({ meals, pantry: [{ name: 'eggs' }, { name: 'flour' }] })
    expect(texts(r.rows)).toEqual(['add:1 lb beef'])
    expect(r.pantrySkipped).toBe(2)
  })

  it('does not count a pantry item the week does not need', () => {
    const r = rowsOf({ meals, pantry: [{ name: 'sugar' }] })
    expect(r.pantrySkipped).toBe(0)
    expect(r.rows).toHaveLength(3)
  })

  it('an expired pantry item does not cover', () => {
    const r = rowsOf({ meals: [{ recipe: recipe('a', '1 cup milk'), date: '2026-12-10' }], pantry: [{ name: 'milk', expiresOn: '2026-12-08' }] })
    expect(texts(r.rows)).toEqual(['add:1 cup milk'])
    expect(r.pantrySkipped).toBe(0)
  })

  it('staples are skipped and counted apart from the pantry', () => {
    const r = rowsOf({ meals, staples: ['flour'] })
    expect(texts(r.rows)).toEqual(['add:3 eggs', 'add:1 lb beef'].sort())
    expect(r.stapleSkipped).toBe(1)
    expect(r.pantrySkipped).toBe(0)
  })
})

describe('items already on the list', () => {
  const item = (id: string, text: string, checked = false) => ({ id, text, checked })

  it('leaves an item that already says enough, and says so', () => {
    const r = rowsOf({ meals: [{ recipe: recipe('a', '2 cups flour') }], items: [item('i1', '3 cups flour')] })
    expect(r.rows).toEqual([])
    expect(r.onListSkipped).toBe(1)
  })

  it('tops up an item that says less in a compatible unit, instead of duplicating', () => {
    const r = rowsOf({ meals: [{ recipe: recipe('a', '3 cups flour') }], items: [item('i1', '2 cups flour')] })
    expect(r.rows).toHaveLength(1)
    expect(r.rows[0]).toMatchObject({ kind: 'update', itemId: 'i1', before: '2 cups flour', text: '3 cups flour' })
    expect(r.onListSkipped).toBe(0)
  })

  it('compares across convertible units', () => {
    const enough = rowsOf({ meals: [{ recipe: recipe('a', '8 tbsp flour') }], items: [item('i1', '1 cup flour')] })
    expect(enough.rows).toEqual([])
    const less = rowsOf({ meals: [{ recipe: recipe('a', '1 lb beef') }], items: [item('i1', '8 oz beef')] })
    expect(texts(less.rows)).toEqual(['update:1 lb beef'])
  })

  it('treats a bare item with no amount as enough', () => {
    const r = rowsOf({ meals: [{ recipe: recipe('a', '3 eggs') }], items: [item('i1', 'eggs')] })
    expect(r.rows).toEqual([])
  })

  it('adds a separate line when the unit cannot be compared', () => {
    const r = rowsOf({ meals: [{ recipe: recipe('a', '2 cups rice') }], items: [item('i1', '1 bag rice')] })
    expect(texts(r.rows)).toEqual(['add:2 cups rice'])
  })

  it('a checked item (bought) does not block a new line', () => {
    const r = rowsOf({ meals: [{ recipe: recipe('a', '2 cups flour') }], items: [item('i1', '2 cups flour', true)] })
    expect(texts(r.rows)).toEqual(['add:2 cups flour'])
  })

  it('a second run with the updated list is a no-op', () => {
    const meals = [{ recipe: recipe('a', '3 cups flour', '1 cup rice') }]
    const first = rowsOf({ meals, items: [item('i1', '2 cups flour')] })
    const items = [item('i1', '3 cups flour'), ...first.rows.filter((x) => x.kind === 'add').map((x, n) => item(`n${n}`, x.text))]
    expect(rowsOf({ meals, items }).rows).toEqual([])
  })
})

describe('summary text', () => {
  it('words the result', () => {
    const rec = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `${i}` }) as never)
    expect(weekSummary({ added: rec(6), updated: rec(1) }, { pantrySkipped: 3 })).toBe('Added 6 items, updated 1. 3 already in the pantry.')
    expect(weekSummary({ added: rec(1), updated: [] })).toBe('Added 1 item.')
    expect(weekSummary({ added: [], updated: rec(2) })).toBe('Updated 2 items.')
    expect(weekSummary({ added: [], updated: [] })).toBe('Nothing added.')
  })
})

describe('database: load, add in one transaction, undo', () => {
  let db: ReturnType<typeof openNodeDriver>
  let repos: Repos
  const ing = (...lines: string[]) => lines.map((item) => ({ item, quantity: '', unit: '' }))
  const logCount = async () => (await db.get<{ n: number }>('SELECT count(*) n FROM change_log'))!.n
  const itemTexts = async () => (await repos.listItems.list('groc')).map((i) => i.text).sort()
  const week = { startDate: '2026-12-07', endDate: '2026-12-13', listId: 'groc' }

  beforeEach(async () => {
    db = openNodeDriver()
    await runMigrations(db)
    await db.exec(`INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'America/New_York')`)
    repos = createRepos(db)
    await repos.recipes.create({ id: 'pasta', household_id: 'h1', title: 'Pasta', ingredients: ing('2 cups flour', '3 eggs') })
    await repos.recipes.create({ id: 'stew', household_id: 'h1', title: 'Stew', ingredients: ing('1 lb beef', '1 cup flour') })
    await repos.lists.create({ id: 'groc', household_id: 'h1', name: 'Groceries', list_type: 'shopping' })
    await repos.lists.create({ id: 'todo', household_id: 'h1', name: 'Chores', list_type: 'todo' })
    await repos.meals.upsertSlot({ household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Pasta', recipe_id: 'pasta' })
    await repos.meals.upsertSlot({ household_id: 'h1', date: '2026-12-08', meal_type: 'dinner', title: 'Stew', recipe_id: 'stew' })
    // A meal typed in by hand has no recipe and no ingredients.
    await repos.meals.upsertSlot({ household_id: 'h1', date: '2026-12-09', meal_type: 'dinner', title: 'Takeout', recipe_id: null })
    // Outside the week.
    await repos.meals.upsertSlot({ household_id: 'h1', date: '2026-12-20', meal_type: 'dinner', title: 'Pasta', recipe_id: 'pasta' })
  })
  afterEach(() => db.close())

  async function preview() {
    const p = await loadWeekGroceries({ repos, ...week })
    if (!p.ok) throw new Error(p.error.message)
    return p
  }

  it('previews the week without writing anything', async () => {
    const before = await logCount()
    const p = await preview()
    expect(p.mealCount).toBe(2)
    expect(p.recipeCount).toBe(2)
    expect(texts(p.rows).sort()).toEqual(['add:1 lb beef', 'add:3 cups flour', 'add:3 eggs'].sort())
    expect(await logCount()).toBe(before)
    expect(await itemTexts()).toEqual([])
  })

  it('reads the pantry and the saved staples', async () => {
    await repos.pantry.upsert({ household_id: 'h1', name: 'eggs' })
    await repos.pantry.upsert({ household_id: 'h1', name: 'flour', is_staple: true })
    const p = await preview()
    expect(texts(p.rows)).toEqual(['add:1 lb beef'])
    // flour is a pantry staple: the staple rule covers it first, so only eggs count as pantry-covered.
    expect(p.pantrySkipped).toBe(1)
    expect(p.stapleSkipped).toBe(0)
  })

  it('an empty week previews nothing and confirming writes nothing', async () => {
    const p = await loadWeekGroceries({ repos, startDate: '2027-01-04', endDate: '2027-01-10', listId: 'groc' })
    expect(p).toMatchObject({ ok: true, rows: [], mealCount: 0 })
    const before = await logCount()
    const res = await addWeekToList(repos, 'groc', [])
    expect(res).toMatchObject({ ok: true, result: { added: [], updated: [], stale: 0 } })
    expect(await logCount()).toBe(before)
  })

  it('refuses a list that is not a shopping list, before any write', async () => {
    const p = await loadWeekGroceries({ repos, ...week, listId: 'todo' })
    expect(p).toMatchObject({ ok: false, error: { code: 'list_not_shopping' } })
    const rows = (await preview()).rows
    const before = await logCount()
    expect(await addWeekToList(repos, 'todo', rows)).toMatchObject({ ok: false, error: { code: 'list_not_shopping' } })
    expect(await addWeekToList(repos, 'nope', rows)).toMatchObject({ ok: false, error: { code: 'list_missing' } })
    expect(await logCount()).toBe(before)
  })

  it('writes only the rows the user kept, in one go, with change_log entries', async () => {
    const rows = (await preview()).rows.filter((r) => r.text !== '3 eggs')
    const before = await logCount()
    const res = await addWeekToList(repos, 'groc', rows)
    expect(res.ok).toBe(true)
    expect(await itemTexts()).toEqual(['1 lb beef', '3 cups flour'])
    expect(await logCount()).toBe(before + 2)
    const log = await db.all<{ table_name: string; op: string }>('SELECT table_name, op FROM change_log ORDER BY seq DESC LIMIT 2')
    expect(log).toEqual([
      { table_name: 'list_items', op: 'I' },
      { table_name: 'list_items', op: 'I' },
    ])
  })

  it('rolls every row back when a write fails halfway', async () => {
    const rows = (await preview()).rows
    expect(rows.length).toBeGreaterThan(1)
    const before = await logCount()
    let n = 0
    const failing: Repos = {
      ...repos,
      tx: (fn) =>
        repos.tx((r) =>
          fn({
            ...r,
            listItems: {
              ...r.listItems,
              create: async (input) => {
                if (++n === 2) throw new Error('disk full')
                return r.listItems.create(input)
              },
            },
          })
        ),
    }
    await expect(addWeekToList(failing, 'groc', rows)).rejects.toThrow('disk full')
    expect(await itemTexts()).toEqual([])
    expect(await logCount()).toBe(before)
  })

  it('does not duplicate: an item added since the preview is skipped, a second run adds nothing', async () => {
    const rows = (await preview()).rows
    await repos.listItems.create({ list_id: 'groc', text: '3 eggs' })
    const res = await addWeekToList(repos, 'groc', rows)
    expect(res).toMatchObject({ ok: true, result: { stale: 1 } })
    expect(await itemTexts()).toEqual(['1 lb beef', '3 cups flour', '3 eggs'])
    const again = await preview()
    expect(again.rows).toEqual([])
    expect(again.onListSkipped).toBe(3)
  })

  it('tops up an existing item and undo restores it and removes the new ones', async () => {
    await repos.listItems.create({ list_id: 'groc', text: '2 cups flour' })
    const p = await preview()
    expect(texts(p.rows).sort()).toEqual(['add:1 lb beef', 'add:3 eggs', 'update:3 cups flour'].sort())
    const res = await addWeekToList(repos, 'groc', p.rows)
    if (!res.ok) throw new Error(res.error.message)
    expect(res.result.added).toHaveLength(2)
    expect(res.result.updated).toEqual([{ id: expect.any(String), before: '2 cups flour', after: '3 cups flour' }])
    expect(await itemTexts()).toEqual(['1 lb beef', '3 cups flour', '3 eggs'])

    const undone = await undoWeekToList(repos, res.result)
    expect(undone).toEqual({ removed: 2, restored: 1 })
    expect(await itemTexts()).toEqual(['2 cups flour'])
  })

  it('undo leaves an item the user changed since', async () => {
    const res = await addWeekToList(repos, 'groc', (await preview()).rows)
    if (!res.ok) throw new Error(res.error.message)
    const eggs = res.result.added.find((i) => i.text === '3 eggs')!
    await repos.listItems.update(eggs.id, { text: '12 eggs' })
    expect(await undoWeekToList(repos, res.result)).toEqual({ removed: 2, restored: 0 })
    expect(await itemTexts()).toEqual(['12 eggs'])
  })
})
