import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'
import type { Repos } from '../db/repos/types'
import { ingredientLines, markRecipeStock, stockLabel, stockOfIngredient } from './recipe-stock'

// lib/utils imports the React Native polyfill (Flow source); Node has crypto already.
vi.mock('react-native-get-random-values', () => ({}))
const { createRepos } = await import('../db/repos/index')
const { loadRecipeGroceries } = await import('./recipe-stock')
const { addWeekToList, undoWeekToList, weekSummary } = await import('./week-groceries')

const stored = (item: string, quantity = '', unit = '') => ({ item, quantity, unit })
const recipe = (...ingredients: unknown[]) => ({ id: 'r', title: 'Pasta', ingredients: ingredients as never, tags: [] as string[] })
const statusOf = (r: ReturnType<typeof markRecipeStock>, entry: unknown) => stockOfIngredient(r, entry)?.status ?? null

describe('marking in stock and missing', () => {
  const five = [stored('flour', '2', 'cups'), stored('eggs', '3'), stored('beef', '1', 'lb'), stored('milk', '1', 'cup'), stored('butter', '2', 'tbsp')]

  it('five ingredients, two in the pantry: two in stock, three missing', () => {
    const r = markRecipeStock({ recipe: recipe(...five), pantry: [{ name: 'Flour' }, { name: 'eggs' }] })
    expect(five.map((e) => statusOf(r, e))).toEqual(['in_pantry', 'in_pantry', 'missing', 'missing', 'missing'])
    expect(r.inPantry).toBe(2)
    expect(r.missing).toBe(3)
  })

  it('matches by presence, whatever the quantity or unit', () => {
    const r = markRecipeStock({ recipe: recipe(stored('flour', '10', 'cups')), pantry: [{ name: 'flour' }] })
    expect(r.inPantry).toBe(1)
  })

  it('matches alias spellings and plurals', () => {
    const entries = [stored('green onions', '2'), stored('Eggs', '2'), '2 cups flour, sifted']
    const r = markRecipeStock({ recipe: recipe(...entries), pantry: [{ name: 'Scallions' }, { name: 'egg' }, { name: 'flour' }] })
    expect(entries.map((e) => statusOf(r, e))).toEqual(['in_pantry', 'in_pantry', 'in_pantry'])
  })

  it('does not call a different product in stock', () => {
    const r = markRecipeStock({ recipe: recipe(stored('sea salt')), pantry: [{ name: 'kosher salt' }] })
    expect(statusOf(r, stored('sea salt'))).toBe('missing')
  })

  it('a staple covers a line the pantry does not, and says so', () => {
    const r = markRecipeStock({ recipe: recipe(stored('salt'), stored('beef')), pantry: [], staples: ['Salt'] })
    expect(stockOfIngredient(r, stored('salt'))).toMatchObject({ status: 'in_pantry', via: 'staple' })
    expect(statusOf(r, stored('beef'))).toBe('missing')
    expect(r.inPantry).toBe(1)
    expect(r.missing).toBe(1)
  })

  it('a pantry item that is also a staple counts as the pantry', () => {
    const r = markRecipeStock({ recipe: recipe(stored('flour')), pantry: [{ name: 'flour' }], staples: ['flour'] })
    expect(stockOfIngredient(r, stored('flour'))).toMatchObject({ status: 'in_pantry', via: 'pantry' })
  })

  it('an expired pantry item is missing on its date, and in stock before it', () => {
    const entries = [stored('milk', '1', 'cup')]
    const pantry = [{ name: 'milk', expiresOn: '2026-12-08' }]
    expect(statusOf(markRecipeStock({ recipe: recipe(...entries), pantry, date: '2026-12-10' }), entries[0])).toBe('missing')
    expect(statusOf(markRecipeStock({ recipe: recipe(...entries), pantry, date: '2026-12-08' }), entries[0])).toBe('in_pantry')
  })

  it('gives headings and unreadable lines no mark, and an optional line only when covered', () => {
    const entries = ['For the sauce:', '!!!', 'parsley, optional', 'beef']
    const none = markRecipeStock({ recipe: recipe(...entries), pantry: [] })
    expect(entries.map((e) => statusOf(none, e))).toEqual([null, null, null, 'missing'])
    const some = markRecipeStock({ recipe: recipe(...entries), pantry: [{ name: 'parsley' }] })
    expect(statusOf(some, 'parsley, optional')).toBe('in_pantry')
  })

  it('reads old string ingredients and the stored objects the same way', () => {
    expect(ingredientLines(stored('flour', '2', 'cups'))).toEqual(['2 cups flour'])
    expect(ingredientLines('2 cups flour')).toEqual(['2 cups flour'])
    expect(ingredientLines(42)).toEqual([])
  })

  it('a recipe with no ingredients marks nothing', () => {
    const r = markRecipeStock({ recipe: recipe(), pantry: [{ name: 'flour' }] })
    expect(r).toMatchObject({ inPantry: 0, missing: 0 })
    expect(r.lines.size).toBe(0)
    expect(markRecipeStock({ recipe: { ...recipe(), ingredients: null as never }, pantry: [] }).lines.size).toBe(0)
  })

  it('counts per ingredient entry, so two identical lines are two', () => {
    const eggs = [stored('eggs', '2'), stored('eggs', '2'), stored('flour', '1', 'cup')]
    const none = markRecipeStock({ recipe: recipe(...eggs), pantry: [] })
    expect(none).toMatchObject({ inPantry: 0, missing: 3 })
    const some = markRecipeStock({ recipe: recipe(...eggs), pantry: [{ name: 'eggs' }] })
    expect(some).toMatchObject({ inPantry: 2, missing: 1 })
  })

  it('treats "salt to taste" as a required line: missing unless the pantry or a staple has salt', () => {
    const salt = 'salt to taste'
    expect(statusOf(markRecipeStock({ recipe: recipe(salt), pantry: [] }), salt)).toBe('missing')
    expect(statusOf(markRecipeStock({ recipe: recipe(salt), pantry: [{ name: 'salt' }] }), salt)).toBe('in_pantry')
    expect(stockOfIngredient(markRecipeStock({ recipe: recipe(salt), pantry: [], staples: ['salt'] }), salt)).toMatchObject({ status: 'in_pantry', via: 'staple' })
  })

  it('has a word that is not a colour: in pantry, missing, or staple', () => {
    expect(stockLabel({ status: 'in_pantry', via: 'pantry' })).toBe('in pantry')
    expect(stockLabel({ status: 'in_pantry' })).toBe('in pantry')
    expect(stockLabel({ status: 'in_pantry', via: 'staple' })).toBe('staple')
    expect(stockLabel({ status: 'missing' })).toBe('missing')
  })
})

describe('database: preview the missing ingredients, add, top up, undo', () => {
  let db: ReturnType<typeof openNodeDriver>
  let repos: Repos
  const logCount = async () => (await db.get<{ n: number }>('SELECT count(*) n FROM change_log'))!.n
  const itemTexts = async () => (await repos.listItems.list('groc')).map((i) => i.text).sort()
  const preview = async (recipeId = 'five', listId = 'groc') => {
    const p = await loadRecipeGroceries({ repos, recipeId, listId, date: '2026-12-12' })
    if (!p.ok) throw new Error(p.error.message)
    return p
  }
  const texts = (p: Awaited<ReturnType<typeof preview>>) => p.rows.map((r) => `${r.kind}:${r.text}`).sort()

  beforeEach(async () => {
    db = openNodeDriver()
    await runMigrations(db)
    await db.exec(`INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'America/New_York')`)
    repos = createRepos(db)
    await repos.recipes.create({
      id: 'five',
      household_id: 'h1',
      title: 'Pasta',
      ingredients: [stored('flour', '2', 'cups'), stored('eggs', '3'), stored('beef', '1', 'lb'), stored('milk', '1', 'cup'), stored('butter', '2', 'tbsp')],
    })
    await repos.recipes.create({ id: 'empty', household_id: 'h1', title: 'Nothing', ingredients: [] })
    await repos.lists.create({ id: 'groc', household_id: 'h1', name: 'Groceries', list_type: 'shopping' })
    await repos.lists.create({ id: 'todo', household_id: 'h1', name: 'Chores', list_type: 'todo' })
    await repos.pantry.upsert({ household_id: 'h1', name: 'flour' })
    await repos.pantry.upsert({ household_id: 'h1', name: 'eggs' })
  })
  afterEach(() => db.close())

  it('previews only the three missing ingredients and writes nothing', async () => {
    const before = await logCount()
    const p = await preview()
    expect(texts(p)).toEqual(['add:1 cup milk', 'add:1 lb beef', 'add:2 tbsp butter'])
    expect(p.pantrySkipped).toBe(2)
    expect(p.stock).toMatchObject({ inPantry: 2, missing: 3 })
    expect(await logCount()).toBe(before)
    expect(await itemTexts()).toEqual([])
  })

  it('reads the saved staples: a staple is in stock and not added', async () => {
    await repos.pantry.upsert({ household_id: 'h1', name: 'butter', is_staple: true })
    const p = await preview()
    expect(texts(p)).toEqual(['add:1 cup milk', 'add:1 lb beef'])
    expect(p.stock.missing).toBe(2)
  })

  it('adds the three, and adding again creates no duplicates', async () => {
    const first = await addWeekToList(repos, 'groc', (await preview()).rows)
    expect(first).toMatchObject({ ok: true, result: { stale: 0 } })
    expect(await itemTexts()).toEqual(['1 cup milk', '1 lb beef', '2 tbsp butter'])
    // The list now covers them: the next preview has nothing to add.
    const again = await preview()
    expect(again.rows).toEqual([])
    expect(again.onListSkipped).toBe(3)
    // A stale preview (same rows confirmed twice) is skipped, not duplicated.
    const stale = await addWeekToList(repos, 'groc', (await preview()).rows.length ? [] : [{ id: 'add:1 cup milk', kind: 'add', key: 'milk', text: '1 cup milk', name: 'milk', recipeIds: [] }])
    expect(stale).toMatchObject({ ok: true, result: { added: [], stale: 1 } })
    expect(await itemTexts()).toEqual(['1 cup milk', '1 lb beef', '2 tbsp butter'])
  })

  it('tops up a line the list has with less than the recipe needs', async () => {
    await repos.listItems.create({ list_id: 'groc', text: '1 lb beef' })
    await repos.listItems.create({ list_id: 'groc', text: '1 cup milk (oat)' })
    await repos.recipes.create({ id: 'big', household_id: 'h1', title: 'Big', ingredients: [stored('milk', '3', 'cups'), stored('beef', '1', 'lb')] })
    const p = await preview('big')
    expect(p.rows).toHaveLength(1)
    expect(p.rows[0]).toMatchObject({ kind: 'update', before: '1 cup milk (oat)', text: '3 cups milk (oat)' })
    const res = await addWeekToList(repos, 'groc', p.rows)
    expect(res.ok && res.result.updated).toEqual([{ id: p.rows[0].itemId, before: '1 cup milk (oat)', after: '3 cups milk (oat)' }])
    expect(await itemTexts()).toEqual(['1 lb beef', '3 cups milk (oat)'])
    // Topping up again is a no-op.
    expect((await preview('big')).rows).toEqual([])
  })

  it('Undo removes what was added and puts a topped-up line back', async () => {
    await repos.listItems.create({ list_id: 'groc', text: '1 cup milk' })
    const before = await itemTexts()
    const p = await preview()
    expect(texts(p).some((t) => t.startsWith('update:'))).toBe(false) // 1 cup milk is enough
    await repos.recipes.create({ id: 'big', household_id: 'h1', title: 'Big', ingredients: [stored('milk', '2', 'cups'), stored('beef', '1', 'lb')] })
    const rows = (await preview('big')).rows
    const res = await addWeekToList(repos, 'groc', rows)
    if (!res.ok) throw new Error('add failed')
    expect(await itemTexts()).toEqual(['1 lb beef', '2 cups milk'])
    expect(weekSummary(res.result, { pantrySkipped: 0 })).toBe('Added 1 item, updated 1.')
    const undone = await undoWeekToList(repos, res.result)
    expect(undone).toEqual({ removed: 1, restored: 1 })
    expect(await itemTexts()).toEqual(before)
  })

  it('Undo leaves an item the user changed since', async () => {
    const res = await addWeekToList(repos, 'groc', (await preview()).rows)
    if (!res.ok) throw new Error('add failed')
    const milk = res.result.added.find((i) => i.text === '1 cup milk')!
    await repos.listItems.update(milk.id, { checked: true })
    expect(await undoWeekToList(repos, res.result)).toEqual({ removed: 2, restored: 0 })
    expect(await itemTexts()).toEqual(['1 cup milk'])
  })

  it('a recipe with no ingredients previews nothing and adds nothing', async () => {
    const p = await preview('empty')
    expect(p.rows).toEqual([])
    expect(p.stock.lines.size).toBe(0)
    const before = await logCount()
    expect(await addWeekToList(repos, 'groc', p.rows)).toMatchObject({ ok: true, result: { added: [], updated: [], stale: 0 } })
    expect(await logCount()).toBe(before)
  })

  it('refuses a list that is not a shopping list, a missing list and a missing recipe', async () => {
    expect(await loadRecipeGroceries({ repos, recipeId: 'five', listId: 'todo' })).toMatchObject({ ok: false, error: { code: 'list_not_shopping' } })
    expect(await loadRecipeGroceries({ repos, recipeId: 'five', listId: 'nope' })).toMatchObject({ ok: false, error: { code: 'list_missing' } })
    expect(await loadRecipeGroceries({ repos, recipeId: 'nope', listId: 'groc' })).toMatchObject({ ok: false, error: { code: 'recipe_missing' } })
  })

  it('what somebody said they do not have is to buy, whatever the pantry says', async () => {
    const have = await loadRecipeGroceries({ repos, recipeId: 'five', listId: 'groc' })
    const not = await loadRecipeGroceries({ repos, recipeId: 'five', listId: 'groc', saidMissing: ['eggs'] })
    if (!have.ok || !not.ok) throw new Error('no preview')
    expect([have.stock.missing, not.stock.missing]).toEqual([3, 4])
    expect(not.rows.length).toBe(have.rows.length + 1)
  })

  it('adds to the list that was chosen', async () => {
    await repos.lists.create({ id: 'party', household_id: 'h1', name: 'Party', list_type: 'shopping' })
    const res = await addWeekToList(repos, 'party', (await preview('five', 'party')).rows)
    expect(res.ok).toBe(true)
    expect(await itemTexts()).toEqual([])
    expect((await repos.listItems.list('party')).map((i) => i.text).sort()).toEqual(['1 cup milk', '1 lb beef', '2 tbsp butter'])
  })
})
