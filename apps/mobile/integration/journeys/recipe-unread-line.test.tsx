/** An ingredient entry that cannot be read (#528): the recipe screen shows it, and an edit of the recipe does not lose it. */
import { describe, expect, it } from 'vitest'
import { renderApp } from '../harness/app'
import { seedHousehold, type SeedFn } from '../harness/seed'
import { typeLong } from '../harness/long-text'

const DAMAGED = [{ name: 'peanut butter' }, { item: '', quantity: '', unit: '' }, null]
const RICE = { item: '1 cup rice', quantity: '', unit: '' }

const seed =
  (ingredients: unknown[]): SeedFn =>
  async (ctx) => {
    await seedHousehold(ctx)
    const { id } = (await ctx.repos.households.get())!
    await ctx.driver.run("INSERT INTO recipes (id, household_id, title, ingredients) VALUES ('r1', ?, 'Rice bowl', ?)", [id, JSON.stringify(ingredients)])
  }

describe('a recipe with lines that cannot be read', () => {
  it('shows them, keeps them when it is edited, and lets a person correct one', async () => {
    const app = await renderApp({ seed: seed([RICE, ...DAMAGED, '1 onion']) })
    const stored = () => JSON.parse(app.db.all<{ ingredients: string }>('SELECT ingredients FROM recipes')[0].ingredients)
    await app.navigate('/recipe/r1')
    for (const text of ['1 cup rice', 'Could not be read: peanut butter', 'This line could not be read.', '1 onion']) expect(app.screen.has(text)).toBe(true)

    await app.press('Edit recipe')
    await app.type('Recipe title', 'Rice and onions')
    await app.press('Save recipe')
    expect(app.db.all('SELECT title FROM recipes')).toEqual([{ title: 'Rice and onions' }])
    expect(stored()).toEqual([RICE, ...DAMAGED, { item: '1 onion', quantity: '', unit: '' }])

    await app.press('Edit recipe')
    await typeLong(app, 'Ingredients, one per line', '1 cup rice\npeanut butter\n1 onion')
    await app.press('Save recipe')
    expect(stored().map((i: { item: string }) => i.item)).toEqual(['1 cup rice', 'peanut butter', '1 onion'])
    expect(app.screen.has(/ould not be read/)).toBe(false)
  })

  it('says which line of a copied recipe has a word that could not be read, until a person writes the word', async () => {
    const line = { item: '2 tbsp [?] butter', quantity: '', unit: '' }
    const app = await renderApp({ seed: seed([RICE, line]) })
    await app.navigate('/recipe/r1')
    expect(app.screen.has('2 tbsp [?] butter')).toBe(true)
    expect(app.screen.queryByLabel(/^2 tbsp \[\?\] butter, not every word could be read/)).toBeTruthy()

    await app.press('Edit recipe')
    await app.type('Recipe title', 'Buttered rice')
    await app.press('Save recipe')
    const stored = () => JSON.parse(app.db.all<{ ingredients: string }>('SELECT ingredients FROM recipes')[0].ingredients)
    expect(stored()[1]).toEqual(line)

    await app.press('Edit recipe')
    await typeLong(app, 'Ingredients, one per line', '1 cup rice\n2 tbsp soft butter')
    await app.press('Save recipe')
    expect(app.screen.has('2 tbsp soft butter')).toBe(true)
    expect(app.screen.queryByLabel(/not every word could be read/)).toBeNull()
  })

  it('adds the item to the shopping list when only what stands beside it cannot be read', async () => {
    const app = await renderApp({ seed: seed([RICE, { item: 'sauce', allergens: { peanut: true } }, { item: '', quantity: '2', unit: 'cups' }, ...DAMAGED]) })
    await app.navigate('/recipe/r1')
    expect(app.screen.has('Could not be read: sauce')).toBe(true)
    const before = app.db.all('SELECT id FROM list_items').length
    await app.press('Add ingredients to shopping list')
    await app.answerAlert(/^(Add|Create)$/)
    await app.answerAlert('OK')
    expect(app.db.all<{ text: string }>('SELECT text FROM list_items ORDER BY rowid').slice(before).map((r) => r.text)).toEqual(['1 cup rice', 'sauce'])
  })
})
