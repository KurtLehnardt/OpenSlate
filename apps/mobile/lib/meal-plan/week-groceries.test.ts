import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'
import type { Repos } from '../db/repos/types'
import type { PlannerRecipe } from '@skylite/shared'
import { buildWeekGroceries, undoSummary, type WeekGroceriesInput, type WeekRow } from './week-groceries'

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
    // The user's own unit is kept: 8 oz becomes 16 oz, not 1 lb.
    expect(texts(less.rows)).toEqual(['update:16 oz beef'])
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

  it('keeps the top of a range instead of rewriting it', () => {
    const r = rowsOf({ meals: [{ recipe: recipe('a', '3 cloves garlic') }], items: [item('i1', '2-3 cloves garlic')] })
    expect(r.rows).toEqual([])
    const more = rowsOf({ meals: [{ recipe: recipe('a', '4 cloves garlic') }], items: [item('i1', '2-3 cloves garlic')] })
    expect(more.rows).toHaveLength(1)
    expect(more.rows[0]).toMatchObject({ kind: 'update', before: '2-3 cloves garlic' })
  })

  it('counts every matching item on the list together', () => {
    const items = [item('i1', '1 cup flour'), item('i2', '2 cups flour')]
    expect(rowsOf({ meals: [{ recipe: recipe('a', '3 cups flour') }], items }).rows).toEqual([])
    const r = rowsOf({ meals: [{ recipe: recipe('a', '4 cups flour') }], items })
    expect(r.rows).toHaveLength(1)
    expect(r.rows[0]).toMatchObject({ kind: 'update', itemId: 'i1', text: '2 cups flour' })
  })

  it('keeps the wording of the item it tops up', () => {
    const r = rowsOf({ meals: [{ recipe: recipe('a', '3 cups flour') }], items: [item('i1', '2 cups flour (King Arthur)')] })
    expect(r.rows[0]).toMatchObject({ kind: 'update', text: '3 cups flour (King Arthur)' })
    const eggs = rowsOf({ meals: [{ recipe: recipe('a', '6 eggs') }], items: [item('i1', '2 large eggs')] })
    expect(eggs.rows[0]).toMatchObject({ kind: 'update', text: '6 large eggs' })
    const mixed = rowsOf({ meals: [{ recipe: recipe('a', '1 lb beef') }], items: [item('i1', '8 oz beef, ground')] })
    expect(mixed.rows[0]).toMatchObject({ kind: 'update', text: '16 oz beef, ground' })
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

describe('undo summary', () => {
  const rec = (n: number) => Array.from({ length: n }, () => ({}) as never)
  it('says what was really undone', () => {
    const done = { added: rec(2), updated: rec(1) }
    expect(undoSummary(done, { removed: 2, restored: 1 })).toBe('Undone. The list is as it was.')
    expect(undoSummary(done, { removed: 1, restored: 1 })).toBe('Undone 2 of 3. 1 item was changed since and left alone.')
    expect(undoSummary(done, { removed: 0, restored: 0 })).toBe('Nothing undone. Those items were changed since, so they were left alone.')
  })
})

describe('performance', () => {
  const scale = (() => {
    const n = Number(process.env.PERF_BUDGET_SCALE)
    return Number.isFinite(n) && n > 0 ? n : 1
  })()

  it('a busy week against a long list stays inside the budget', () => {
    const meals = Array.from({ length: 21 }, (_, m) => ({
      recipe: recipe(`r${m}`, ...Array.from({ length: 12 }, (_, i) => `${1 + (i % 3)} cups ingredient${(m + i) % 40} ${m}`)),
      date: '2026-12-07',
    }))
    const items = Array.from({ length: 300 }, (_, i) => ({ id: `i${i}`, text: `${1 + (i % 4)} cups ingredient${i % 60} 0`, checked: i % 7 === 0 }))
    const runs: number[] = []
    for (let n = 0; n < 5; n++) {
      const t = performance.now()
      const r = buildWeekGroceries({ meals, pantry: [{ name: 'ingredient1 1' }], list: shopping, items })
      runs.push(performance.now() - t)
      expect(r.ok).toBe(true)
    }
    runs.sort((a, b) => a - b)
    expect(runs[2]).toBeLessThan(100 * scale)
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
    // flour is in the pantry AND a staple: it still counts as pantry-covered, and is not counted twice as a staple.
    expect(p.pantrySkipped).toBe(2)
    expect(p.stapleSkipped).toBe(0)
  })

  it('leaves out the meals of a hidden category, and brings them back when it is shown again (#307)', async () => {
    await repos.meals.upsertSlot({ household_id: 'h1', date: '2026-12-10', meal_type: 'snack', title: 'Pasta', recipe_id: 'pasta' })
    const withSnack = await preview()
    expect(withSnack.mealCount).toBe(3)
    await repos.households.patchSettings({ meal_plan: { categories: { snack: { hidden: true } } } })
    const hidden = await preview()
    expect(hidden.mealCount).toBe(2)
    expect(texts(hidden.rows).sort()).toEqual(['add:1 lb beef', 'add:3 cups flour', 'add:3 eggs'].sort())
    // The meal itself is still saved.
    expect((await repos.meals.listRange('h1', week.startDate, week.endDate)).some((m) => m.meal_type === 'snack')).toBe(true)
    await repos.households.patchSettings({ meal_plan: { categories: { snack: { hidden: null } } } })
    expect((await preview()).mealCount).toBe(3)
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
  it('does not rewrite an item the user changed between the preview and the confirm', async () => {
    const original = await repos.listItems.create({ list_id: 'groc', text: '2 cups flour' })
    const rows = (await preview()).rows
    expect(rows.find((r) => r.kind === 'update')).toBeTruthy()
    await repos.listItems.update(original.id, { text: '2 cups flour, organic' })
    const res = await addWeekToList(repos, 'groc', rows)
    if (!res.ok) throw new Error(res.error.message)
    expect(res.result.updated).toEqual([])
    expect(res.result.stale).toBe(1)
    expect(await itemTexts()).toEqual(['1 lb beef', '2 cups flour, organic', '3 eggs'])
    // A checked item (bought since the preview) is not touched either.
    const bought = await repos.listItems.create({ list_id: 'groc', text: '1 cup rice' })
    const first = await addWeekToList(repos, 'groc', [
      { id: `update:${bought.id}`, kind: 'update', key: 'rice', text: '2 cups rice', name: 'rice', itemId: bought.id, before: '1 cup rice', recipeIds: [] },
    ])
    await repos.listItems.toggle(bought.id, true)
    const again = await addWeekToList(repos, 'groc', [
      { id: `update:${bought.id}`, kind: 'update', key: 'rice', text: '2 cups rice', name: 'rice', itemId: bought.id, before: '1 cup rice', recipeIds: [] },
    ])
    expect(first.ok && first.result.updated).toHaveLength(1)
    expect(again).toMatchObject({ ok: true, result: { updated: [], stale: 1 } })
  })

  it('undo leaves an edited top-up and a checked-off item alone, and reports the counts', async () => {
    const flour = await repos.listItems.create({ list_id: 'groc', text: '2 cups flour' })
    const res = await addWeekToList(repos, 'groc', (await preview()).rows)
    if (!res.ok) throw new Error(res.error.message)
    expect(res.result.updated).toHaveLength(1)
    await repos.listItems.update(flour.id, { text: '3 cups flour (bread)' })
    const beef = res.result.added.find((i) => i.text === '1 lb beef')!
    await repos.listItems.toggle(beef.id, true)
    const out = await undoWeekToList(repos, res.result)
    expect(out).toEqual({ removed: 1, restored: 0 })
    expect(await itemTexts()).toEqual(['1 lb beef', '3 cups flour (bread)'])
    expect(undoSummary(res.result, out)).toBe('Undone 1 of 3. 2 items were changed since and left alone.')
  })

  it('writes a change_log entry for each insert, update and delete', async () => {
    await repos.listItems.create({ list_id: 'groc', text: '2 cups flour' })
    const res = await addWeekToList(repos, 'groc', (await preview()).rows)
    if (!res.ok) throw new Error(res.error.message)
    const ops = async (since: number) =>
      (await db.all<{ table_name: string; op: string }>('SELECT table_name, op FROM change_log WHERE seq > ? ORDER BY seq', [since])).map((r) => `${r.table_name}:${r.op}`)
    const mark = async () => (await db.get<{ s: number | null }>('SELECT max(seq) s FROM change_log'))!.s ?? 0
    const afterAdd = await ops(0)
    expect(afterAdd.filter((x) => x === 'list_items:U')).toHaveLength(1)
    expect(afterAdd.filter((x) => x === 'list_items:I')).toHaveLength(3)
    const m = (await mark()) 
    await undoWeekToList(repos, res.result)
    // 2 added rows deleted, 1 text restored.
    expect((await ops(m)).sort()).toEqual(['list_items:D', 'list_items:D', 'list_items:U'])
  })
})
