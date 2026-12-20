import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../migrations'
import { openNodeDriver } from '../testing/node-driver'
import type { Repos } from './types'

// lib/utils imports the React Native polyfill (Flow source); Node has crypto already.
vi.mock('react-native-get-random-values', () => ({}))
const { createRepos } = await import('./index')

let db: ReturnType<typeof openNodeDriver>
let repos: Repos

const log = (table: string) =>
  db.all<{ op: string; row_id: string }>('SELECT op, row_id FROM change_log WHERE table_name = ? ORDER BY seq', [table])

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`INSERT INTO households (id, name) VALUES ('h1', 'Home')`)
  repos = createRepos(db)
})
afterEach(() => db.close())

describe('meals repo', () => {
  it('upsertSlot inserts into an empty slot', async () => {
    const m = await repos.meals.upsertSlot({ household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Pasta' })
    expect(m).toMatchObject({ household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Pasta', recipe_id: null })
    expect(m.id).toBeTruthy()
    expect((await log('meals')).map((l) => l.op)).toEqual(['I'])
  })

  it('upsertSlot replaces within a slot, keeps the id and logs a U', async () => {
    const recipe = await repos.recipes.create({ household_id: 'h1', title: 'Soup' })
    const first = await repos.meals.upsertSlot({ household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Pasta' })
    const second = await repos.meals.upsertSlot({
      id: 'ignored-id',
      household_id: 'h1',
      date: '2026-12-07',
      meal_type: 'dinner',
      title: 'Soup night',
      recipe_id: recipe.id,
    })
    expect(second.id).toBe(first.id)
    expect(second).toMatchObject({ title: 'Soup night', recipe_id: recipe.id })
    const rows = await repos.meals.listRange('h1', '2026-12-07', '2026-12-07')
    expect(rows).toHaveLength(1)
    expect((await log('meals')).map((l) => [l.op, l.row_id])).toEqual([
      ['I', first.id],
      ['U', first.id],
    ])
    // Re-planning back to a plain title clears the recipe link.
    const third = await repos.meals.upsertSlot({ household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Takeout' })
    expect(third).toMatchObject({ id: first.id, title: 'Takeout', recipe_id: null })
  })

  it('slots are independent per date and meal type', async () => {
    await repos.meals.upsertSlot({ household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'A' })
    await repos.meals.upsertSlot({ household_id: 'h1', date: '2026-12-07', meal_type: 'lunch', title: 'B' })
    await repos.meals.upsertSlot({ household_id: 'h1', date: '2026-12-08', meal_type: 'dinner', title: 'C' })
    expect(await repos.meals.listRange('h1', '2026-12-01', '2026-12-31')).toHaveLength(3)
  })

  it('listRange is inclusive on both ends and sorts by date then meal type', async () => {
    const plan: [string, 'breakfast' | 'lunch' | 'dinner' | 'snack'][] = [
      ['2026-12-09', 'dinner'],
      ['2026-12-08', 'snack'],
      ['2026-12-08', 'dinner'],
      ['2026-12-08', 'breakfast'],
      ['2026-12-08', 'lunch'],
      ['2026-12-07', 'dinner'], // before range
      ['2026-12-10', 'lunch'], // after range
      ['2026-12-09', 'breakfast'],
    ]
    for (const [date, meal_type] of plan) {
      await repos.meals.upsertSlot({ household_id: 'h1', date, meal_type, title: `${date} ${meal_type}` })
    }
    const got = await repos.meals.listRange('h1', '2026-12-08', '2026-12-09')
    expect(got.map((m) => `${m.date} ${m.meal_type}`)).toEqual([
      '2026-12-08 breakfast',
      '2026-12-08 lunch',
      '2026-12-08 dinner',
      '2026-12-08 snack',
      '2026-12-09 breakfast',
      '2026-12-09 dinner',
    ])
    expect(await repos.meals.listRange('h1', '2026-12-09', '2026-12-09')).toHaveLength(2)
    expect(await repos.meals.listRange('h1', '2026-12-11', '2026-12-08')).toEqual([])
  })

  it('remove clears the slot so it can be planned again with a new id', async () => {
    const m = await repos.meals.upsertSlot({ household_id: 'h1', date: '2026-12-07', meal_type: 'lunch', title: 'X' })
    expect(await repos.meals.remove(m.id)).toBe(true)
    expect(await repos.meals.remove(m.id)).toBe(false)
    expect(await repos.meals.listRange('h1', '2026-12-07', '2026-12-07')).toEqual([])
    const again = await repos.meals.upsertSlot({ household_id: 'h1', date: '2026-12-07', meal_type: 'lunch', title: 'Y' })
    expect(again.id).not.toBe(m.id)
    expect((await log('meals')).map((l) => l.op)).toEqual(['I', 'D', 'I'])
  })

  it('create, get and update work; update of an unknown id resolves null', async () => {
    const m = await repos.meals.create({ household_id: 'h1', date: '2026-12-07', meal_type: 'snack', title: 'Fruit' })
    expect(await repos.meals.get(m.id)).toEqual(m)
    expect(await repos.meals.update(m.id, { title: 'Apple' })).toMatchObject({ id: m.id, title: 'Apple' })
    expect(await repos.meals.update('nope', { title: 'x' })).toBeNull()
  })

  it('rejects a malformed date at the database', async () => {
    await expect(
      repos.meals.upsertSlot({ household_id: 'h1', date: '12/07/2026', meal_type: 'dinner', title: 'x' })
    ).rejects.toThrow()
  })
})

describe('recipes repo', () => {
  it('round-trips ingredients, instructions and tags as JSON arrays', async () => {
    const ingredients = [
      { item: 'Flour', quantity: '2', unit: 'cups' },
      { item: 'Salt "fine"', quantity: '', unit: '' },
    ]
    const instructions = ['Mix', 'Bake at 200°C', 'Say "done"']
    const r = await repos.recipes.create({
      household_id: 'h1',
      title: 'Bread',
      ingredients,
      instructions,
      tags: ['baking', 'café'],
    })
    expect(r.source).toBe('manual')
    const back = (await repos.recipes.get(r.id))!
    expect(back.ingredients).toEqual(ingredients)
    expect(back.instructions).toEqual(instructions)
    expect(back.tags).toEqual(['baking', 'café'])
    expect(Array.isArray(back.ingredients)).toBe(true)
  })

  it('defaults JSON columns to empty arrays and round-trips updates', async () => {
    const r = await repos.recipes.create({ household_id: 'h1', title: 'Plain' })
    expect([r.ingredients, r.instructions, r.tags]).toEqual([[], [], []])
    const u = await repos.recipes.update(r.id, { tags: ['a'], instructions: ['one'], source: 'imported', description: 'd' })
    expect(u).toMatchObject({ tags: ['a'], instructions: ['one'], source: 'imported', description: 'd', ingredients: [] })
    expect(await repos.recipes.update('nope', { title: 'x' })).toBeNull()
  })

  it('logs I and U in change_log', async () => {
    const r = await repos.recipes.create({ household_id: 'h1', title: 'A' })
    await repos.recipes.update(r.id, { title: 'B' })
    expect((await log('recipes')).map((l) => l.op)).toEqual(['I', 'U'])
  })

  it('deleting a recipe nulls meals.recipe_id and keeps the meal', async () => {
    const r = await repos.recipes.create({ household_id: 'h1', title: 'Soup' })
    const m = await repos.meals.upsertSlot({
      household_id: 'h1',
      date: '2026-12-07',
      meal_type: 'dinner',
      title: 'Soup',
      recipe_id: r.id,
    })
    expect(await repos.recipes.remove(r.id)).toBe(true)
    expect(await repos.recipes.remove(r.id)).toBe(false)
    expect(await repos.recipes.get(r.id)).toBeNull()
    const after = (await repos.meals.get(m.id))!
    expect(after.recipe_id).toBeNull()
    expect(after.title).toBe('Soup')
  })

  it('list sorts by title case-insensitively', async () => {
    for (const title of ['banana bread', 'Apple pie', 'cherry tart', 'Banana Split']) {
      await repos.recipes.create({ household_id: 'h1', title })
    }
    expect((await repos.recipes.list('h1')).map((r) => r.title)).toEqual([
      'Apple pie',
      'banana bread',
      'Banana Split',
      'cherry tart',
    ])
  })

  it('search matches title or description case-insensitively and treats wildcards literally', async () => {
    await repos.recipes.create({ household_id: 'h1', title: 'Pasta', description: 'Quick weeknight' })
    await repos.recipes.create({ household_id: 'h1', title: 'Salad', description: '100% fresh' })
    await repos.recipes.create({ household_id: 'h1', title: 'Soup' })
    expect((await repos.recipes.search('h1', 'PAS')).map((r) => r.title)).toEqual(['Pasta'])
    expect((await repos.recipes.search('h1', 'weeknight')).map((r) => r.title)).toEqual(['Pasta'])
    expect((await repos.recipes.search('h1', '100%')).map((r) => r.title)).toEqual(['Salad'])
    expect((await repos.recipes.search('h1', '%')).map((r) => r.title)).toEqual(['Salad']) // only the literal %
    expect(await repos.recipes.search('h1', '_asta')).toEqual([])
    expect(await repos.recipes.search('h1', '  ')).toHaveLength(3)
  })

  it('getMany orders by title, skips unknown ids, dedupes and short-circuits on empty', async () => {
    const c = await repos.recipes.create({ household_id: 'h1', title: 'carrot soup' })
    const a = await repos.recipes.create({ household_id: 'h1', title: 'Apple pie' })
    const b = await repos.recipes.create({ household_id: 'h1', title: 'Bagel' })
    const got = await repos.recipes.getMany([c.id, 'missing', a.id, c.id, b.id])
    expect(got.map((r) => r.title)).toEqual(['Apple pie', 'Bagel', 'carrot soup'])
    expect(await repos.recipes.getMany([])).toEqual([])
    expect(await repos.recipes.getMany(['missing'])).toEqual([])
  })

  it('cascades from household deletion', async () => {
    await repos.recipes.create({ household_id: 'h1', title: 'Gone' })
    await repos.meals.upsertSlot({ household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Gone' })
    await db.run('DELETE FROM households WHERE id = ?', ['h1'])
    expect(await repos.recipes.list('h1')).toEqual([])
    expect(await repos.meals.listRange('h1', '2026-12-01', '2026-12-31')).toEqual([])
  })
})

describe('inside repos.tx', () => {
  it('uses the tx-bound repos and rolls back both writes together', async () => {
    await expect(
      repos.tx(async (r) => {
        const rec = await r.recipes.create({ household_id: 'h1', title: 'Temp' })
        await r.meals.upsertSlot({ household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'T', recipe_id: rec.id })
        throw new Error('boom')
      })
    ).rejects.toThrow('boom')
    expect(await repos.recipes.list('h1')).toEqual([])
    expect(await repos.meals.listRange('h1', '2026-12-01', '2026-12-31')).toEqual([])
  })
})

describe('recipes repo: source_url (v6)', () => {
  it('creates, reads and updates a source link', async () => {
    const r = await repos.recipes.create({ household_id: 'h1', title: 'Chili', source_url: '  https://chili.example.com/r?x=1  ' })
    expect(r.source_url).toBe('https://chili.example.com/r?x=1')
    expect((await repos.recipes.get(r.id))!.source_url).toBe('https://chili.example.com/r?x=1')
    expect((await repos.recipes.list('h1'))[0].source_url).toBe('https://chili.example.com/r?x=1')
    const u = await repos.recipes.update(r.id, { source_url: 'http://other.example.com/' })
    expect(u!.source_url).toBe('http://other.example.com/')
    // Leaving it out keeps it; null or blank clears it.
    expect((await repos.recipes.update(r.id, { title: 'Chili 2' }))!.source_url).toBe('http://other.example.com/')
    expect((await repos.recipes.update(r.id, { source_url: '   ' }))!.source_url).toBeNull()
    await repos.recipes.update(r.id, { source_url: 'https://a.example.com/' })
    expect((await repos.recipes.update(r.id, { source_url: null }))!.source_url).toBeNull()
  })

  it('a recipe without a link reads null', async () => {
    const r = await repos.recipes.create({ household_id: 'h1', title: 'Soup' })
    expect(r.source_url).toBeNull()
  })

  it.each([
    'ftp://files.example.com/r',
    'javascript:alert(1)',
    'example.com/r',
    'https://user:pw@example.com/',
    'https://example.com/a b',
    'https://example.com/\u0000x',
    `https://example.com/${'a'.repeat(2048)}`,
  ])('refuses %s on create and on update, writing nothing', async (bad) => {
    await expect(repos.recipes.create({ household_id: 'h1', title: 'Bad', source_url: bad })).rejects.toThrow(/source link/)
    expect(await repos.recipes.list('h1')).toEqual([])
    const r = await repos.recipes.create({ household_id: 'h1', title: 'Good', source_url: 'https://ok.example.com/' })
    await db.run('DELETE FROM change_log')
    await expect(repos.recipes.update(r.id, { source_url: bad, title: 'Changed' })).rejects.toThrow(/source link/)
    expect(await repos.recipes.get(r.id)).toMatchObject({ title: 'Good', source_url: 'https://ok.example.com/' })
    expect(await log('recipes')).toEqual([])
  })
})

describe('web-link import writes recipes.source_url (#148)', () => {
  it('saves the page address to the column, not the description, as the review form does', async () => {
    const { extractRecipeFromHtml, isWebExtractError } = await import('@skylite/shared')
    const { draftFromWeb } = await import('../../recipe-import/web-draft')
    const { checkSourceUrl } = await import('../../recipe-source-url')
    const page = `<script type="application/ld+json">{"@type":"Recipe","name":"Vegan Chili","description":"Smoky.","recipeIngredient":["2 cans beans"],"recipeInstructions":["Simmer."]}</script>`
    const web = extractRecipeFromHtml(page, 'https://chili.example.com/vegan-chili')
    if (isWebExtractError(web)) throw new Error(web.error)
    const draft = draftFromWeb(web)
    // What app/recipe/new.tsx handleSave sends for the draft.
    const link = checkSourceUrl(draft.sourceUrl ?? '')
    if (!link.ok) throw new Error(link.message)
    const r = await repos.recipes.create({
      household_id: 'h1',
      title: draft.title,
      description: draft.description || null,
      source: 'imported',
      source_url: link.value,
    })
    const row = await db.get<{ description: string; source_url: string }>('SELECT description, source_url FROM recipes WHERE id = ?', [r.id])
    expect(row).toEqual({ description: 'Smoky.', source_url: 'https://chili.example.com/vegan-chili' })
  })
})
