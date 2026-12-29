/** The one reader of stored ingredients, and the way of an entry that cannot be read through the form, a restore and sync (#528). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from './db/migrations'
import { openNodeDriver } from './db/testing/node-driver'
import { toPlannerRecipe } from './meal-plan/apply'
import { ingredientsFromForm, ingredientsFromText, ingredientsToForm, ingredientsToText, isWhole, readIngredients, shownIngredient, unreadableEntries } from './recipe-form'
import { FakeCloudKit } from './sync/testing/fake-cloudkit'
import { makePair, syncUntilQuiet } from './sync/testing/device'

vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => {}, getItemAsync: async () => null, setItemAsync: async () => {} }))
const { exportJson, importBackup } = await import('./db/backup')

const FLOUR = { item: 'flour', quantity: '2', unit: 'cups' }
const DAMAGED = [{ name: 'peanut butter', quantity: '2 tbsp' }, { item: '', quantity: '', unit: '' }, { item: 7 }, { item: { name: 'eggs' } }, null, 7, ' ', ['milk'], {}]
const save = (stored: unknown, change = (text: string) => text) => {
  const { text, kept } = ingredientsToForm(stored)
  return ingredientsFromForm(change(text), kept)
}

describe('readIngredients', () => {
  it('reads what the app writes, and text from older imports, as before', () => {
    expect(readIngredients([FLOUR, '1 onion', { item: 'salt\npepper', quantity: '', unit: '' }]).map(({ lines, unreadText, readable }) => [lines, unreadText, readable])).toEqual([
      [['2 cups flour'], [], true],
      [['1 onion'], [], true],
      [['salt', 'pepper'], [], true],
    ])
    expect(readIngredients([])).toEqual([])
  })

  it('reads an amount that is a number, and a missing one', () => {
    expect(readIngredients([{ item: 'eggs', quantity: 2 }, { item: 'salt', quantity: 0, unit: null }]).flatMap((e) => e.lines)).toEqual(['2 eggs', 'salt'])
  })

  it('finds each text by itself, in the order it is stored', () => {
    expect(readIngredients([{ item: { a: 'peanut', b: ['free range eggs', { c: 'milk\nrice' }] }, unit: 'cup' }])[0]).toMatchObject({
      lines: [], unreadText: ['peanut', 'free range eggs', 'milk', 'rice', 'cup'], readable: false,
    })
  })

  it('is not stopped by an entry that is nested very deeply', () => {
    let deep: unknown = 'peanut'
    for (let i = 0; i < 100_000; i++) deep = [deep]
    expect(readIngredients([{ item: deep }])[0].unreadText).toEqual(['peanut'])
  })

  it('reads an entry with text or nothing in its other fields, and only such a one', () => {
    expect(readIngredients([{ ...FLOUR, note: 'sifted', id: null }, { ...FLOUR, quantity: 2 }, { ...FLOUR, id: 3 }, { ...FLOUR, tags: [] }]).map((e) => [e.lines, e.readable])).toEqual([
      [['2 cups flour'], true],
      [['2 cups flour'], true],
      [['2 cups flour'], false],
      [['2 cups flour'], false],
    ])
  })

  it('gives the rules the words of an amount that are no unit, and changes nothing else for them', () => {
    const amounts = [['2', 'cups'], ['1 1/2', 'Tbsp.'], ['8 fl oz', ''], ['', ''], ['½', 'T'], ['2', 'large'], ['1 dozen', '']]
    const stored = amounts.map(([quantity, unit]) => ({ item: 'free range eggs', quantity, unit }))
    expect(readIngredients(stored).map((e) => e.amountWords)).toEqual([[], [], [], [], [], ['large'], ['1 dozen']])
    expect(readIngredients(stored).every((e) => e.readable && e.unreadText.length === 0)).toBe(true)
    expect(readIngredients(stored).map(shownIngredient)).toEqual(stored.map((i) => ingredientsToText([i])))
    expect(ingredientsToForm(stored).text).toBe(ingredientsToText(stored))
    expect(toPlannerRecipe({ id: 'a', title: 'Eggs', tags: [], ingredients: stored.slice(0, 5) })).not.toHaveProperty('unreadText')
    // An item of two lines stays two lines in the form.
    expect(ingredientsToForm([{ item: 'eggs\nmilk', quantity: '2', unit: 'large' }])).toEqual({ text: '2 large eggs\nmilk', kept: [] })
  })

  it('reads an entry with very many values', () => {
    const many = Array.from({ length: 300_000 }, () => 'rice')
    for (const names of [many, [many.join('\n')]]) {
      expect(readIngredients([{ names }])[0].unreadText).toHaveLength(300_000)
      expect(toPlannerRecipe({ id: 'a', title: 'Rice', tags: [], ingredients: [{ names }] }).unreadText).toHaveLength(300_000)
    }
    expect(toPlannerRecipe({ id: 'a', title: 'Rice', tags: [], ingredients: [{ item: many.join('\n') }] }).ingredients).toHaveLength(300_000)
  })

  it('counts each entry that cannot be read, and something that is no list as one', () => {
    expect(unreadableEntries([FLOUR, ...DAMAGED])).toBe(DAMAGED.length)
    for (const stored of ['peanuts', { item: 'peanuts' }, null, undefined, 7]) expect(unreadableEntries(stored)).toBe(1)
  })
})

describe('isWhole', () => {
  it('is false for a line with a word that could not be read, which is stored and shown as any other', () => {
    const lines = ['2 tbsp [?] butter', { item: 'butter', quantity: '[?]', unit: 'g' }, { ...FLOUR, note: '[?]' }]
    const read = readIngredients(lines)
    expect(read.map((e) => [e.readable, isWhole(e)])).toEqual([[true, false], [true, false], [true, false]])
    expect(read.map(shownIngredient)).toEqual(['2 tbsp [?] butter', '[?] g butter', '2 cups flour ([?])'])
    expect(unreadableEntries([FLOUR, ...lines])).toBe(3)
    expect(readIngredients([FLOUR, 'eggs [2]', 'salt?']).every(isWhole)).toBe(true)
    expect(readIngredients(DAMAGED).some(isWhole)).toBe(false)
  })
})

describe('the recipe screen', () => {
  it('shows an entry that cannot be read with the text that was found in it', () => {
    expect(readIngredients([FLOUR, ...DAMAGED]).map(shownIngredient)).toEqual([
      '2 cups flour',
      'Could not be read: peanut butter, 2 tbsp',
      'This line could not be read.',
      'This line could not be read.',
      'Could not be read: eggs',
      'This line could not be read.',
      'This line could not be read.',
      'This line could not be read.',
      'Could not be read: milk',
      'This line could not be read.',
    ])
    expect(readIngredients([{ ...FLOUR, note: 'may contain nuts' }]).map(shownIngredient)).toEqual(['2 cups flour (may contain nuts)'])
  })
})

describe('the form', () => {
  it('holds and stores healthy ingredients as before', () => {
    const stored = [FLOUR, { item: 'eggs', quantity: '', unit: '' }]
    expect(ingredientsToForm(stored)).toEqual({ text: ingredientsToText(stored), kept: [] })
    expect(save(stored)).toEqual(ingredientsFromText('2 cups flour\neggs'))
  })

  it('keeps plain text, which it dropped before', () => {
    expect(save(['1 onion'])).toEqual(ingredientsFromText('1 onion'))
  })

  it('puts every entry back that it cannot hold as text, in its place', () => {
    const note = { ...FLOUR, note: 'may contain nuts' }
    expect(save([...DAMAGED, note, FLOUR], (text) => `1 egg\n${text}`)).toEqual([...ingredientsFromText('1 egg'), ...DAMAGED, note, ...ingredientsFromText('2 cups flour')])
  })

  it('keeps two entries apart that have the same line', () => {
    const two = [{ ...FLOUR, note: 'organic' }, { ...FLOUR, tip: 'organic' }]
    expect(ingredientsToForm(two).text).toBe('2 cups flour (organic)\n2 cups flour (organic)')
    expect(save(two)).toEqual(two)
  })

  it('lets a person correct such a line or delete it', () => {
    expect(ingredientsToForm([FLOUR, { name: 'peanut butter' }]).text).toBe('2 cups flour\nCould not be read: {"name":"peanut butter"}')
    expect(save([FLOUR, { name: 'peanut butter' }], (t) => t.replace(/Could.*/, 'peanut butter'))).toEqual(ingredientsFromText('2 cups flour\npeanut butter'))
    expect(save([FLOUR, { name: 'peanut butter' }], (t) => t.replace(/\nCould.*/, ''))).toEqual(ingredientsFromText('2 cups flour'))
  })
})

describe('a stored entry that cannot be read', () => {
  const stored = JSON.stringify([FLOUR, ...DAMAGED])
  let db: ReturnType<typeof openNodeDriver>
  beforeEach(async () => {
    db = openNodeDriver()
    await runMigrations(db)
  })
  afterEach(() => db.close())

  it('is the same after a backup and a restore', async () => {
    await db.run("INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'UTC')")
    await db.run("INSERT INTO recipes (id, household_id, title, ingredients) VALUES ('r1', 'h1', 'Cake', ?)", [stored])
    const file = JSON.stringify(await exportJson(db))
    await db.run('DELETE FROM recipes')
    await importBackup(db, file)
    expect(await db.get('SELECT ingredients FROM recipes')).toEqual({ ingredients: stored })
  })

  it('is the same on another device, and after that device changed the recipe', async () => {
    const { ipad, phone } = await makePair(new FakeCloudKit(), {
      seed: (d) => d.insert('recipes', { id: 'r1', household_id: 'h1', title: 'Cake', ingredients: stored }),
    })
    expect(await phone.all('recipes')).toMatchObject([{ id: 'r1', ingredients: stored }])
    phone.tick(60_000)
    await phone.update('recipes', 'r1', { title: 'Birthday cake' })
    await syncUntilQuiet([ipad, phone])
    for (const d of [ipad, phone]) {
      expect(await d.all('recipes')).toMatchObject([{ title: 'Birthday cake', ingredients: stored }])
      expect(await d.quarantine()).toEqual([])
    }
  })
})
