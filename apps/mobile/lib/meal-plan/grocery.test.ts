import { buildShoppingList, planMeals, type PlannerRecipe } from '@skylite/shared'
import { describe, expect, it } from 'vitest'
import { groceryAdditions, type GroceryInput, type GroceryResult } from './grocery'

const SHOPPING = { id: 'l1', list_type: 'shopping' }
const recipe = (id: string, ingredients: string[], servings?: number | null): PlannerRecipe => ({ id, title: id, ingredients, servings })
const item = (text: string, checked = false) => ({ text, checked })

function run(over: Partial<GroceryInput> & { recipes?: PlannerRecipe[] }): GroceryResult {
  const { recipes = [], ...rest } = over
  return groceryAdditions({
    meals: recipes.map((r) => ({ recipe: r })),
    pantry: [],
    list: SHOPPING,
    items: [],
    ...rest,
  })
}
function lines(over: Partial<GroceryInput> & { recipes?: PlannerRecipe[] }): string[] {
  const r = run(over)
  if (!r.ok) throw new Error(`unexpected error ${r.error.code}`)
  return r.lines
}

describe('output lines', () => {
  it('words lines like "2 cups flour", one per ingredient, in key order', () => {
    expect(lines({ recipes: [recipe('a', ['2 cups flour', '3 eggs', '1 can diced tomatoes', '1 tsp salt'])] })).toEqual([
      '1 can diced tomatoes',
      '3 eggs',
      '2 cups flour',
      '1 tsp salt',
    ])
  })

  it('carries the key and the recipes that need each line', () => {
    const r = run({ recipes: [recipe('b', ['1 cup flour']), recipe('a', ['2 tbsp flour'])] })
    expect(r).toMatchObject({ ok: true, additions: [{ key: 'flour', text: '1 1/8 cups flour', recipeIds: ['a', 'b'] }] })
  })
})

describe('unit-aware merge', () => {
  it.each([
    ['1 cup + 2 tbsp', [['1 cup flour'], ['2 tbsp flour']], ['1 1/8 cups flour']],
    ['2 tbsp + 1 cup (order does not matter)', [['2 tbsp flour'], ['1 cup flour']], ['1 1/8 cups flour']],
    ['same unit adds up', [['1 cup rice'], ['2 cups rice']], ['3 cups rice']],
    ['weights', [['1 lb beef'], ['8 oz beef']], ['1 1/2 lb beef']],
    ['different families stay separate', [['1 cup rice'], ['1 package rice']], ['1 cup rice', '1 package rice']],
    ['an unspecified amount is absorbed', [['2 cups flour'], ['flour']], ['2 cups flour']],
    ['bare counts add up', [['2 eggs'], ['3 eggs']], ['5 eggs']],
    ['compound amount in one recipe', [['1 cup plus 2 tbsp flour']], ['1 1/8 cups flour']],
  ])('%s', (_name, recipes, expected) => {
    expect(lines({ recipes: recipes.map((ing, i) => recipe(`r${i}`, ing)) })).toEqual(expected)
  })
})

describe('pantry', () => {
  const r = recipe('a', ['2 cups flour', '3 eggs', '1 onion'])

  it('an empty pantry leaves every ingredient missing', () => {
    expect(lines({ recipes: [r], pantry: [] })).toEqual(['3 eggs', '2 cups flour', '1 onion'])
  })

  it('a covered ingredient is left out, whatever the quantity (presence only)', () => {
    expect(lines({ recipes: [r], pantry: [{ name: 'Large eggs' }] })).toEqual(['2 cups flour', '1 onion'])
    expect(lines({ recipes: [r], pantry: [{ name: 'Egg' }] })).toEqual(['2 cups flour', '1 onion'])
  })

  it('a pantry that covers everything gives an empty list, not an error', () => {
    const res = run({ recipes: [r], pantry: [{ name: 'Flour' }, { name: 'Eggs' }, { name: 'Onion' }] })
    expect(res).toEqual({ ok: true, additions: [], lines: [], skipped: [] })
  })

  it('uses the coverage rule: salt does not cover kosher salt, kosher salt covers salt', () => {
    expect(lines({ recipes: [recipe('a', ['1 tsp kosher salt'])], pantry: [{ name: 'Salt' }] })).toEqual(['1 tsp kosher salt'])
    expect(lines({ recipes: [recipe('a', ['1 tsp salt'])], pantry: [{ name: 'Kosher salt' }] })).toEqual([])
  })

  it('a pantry item that has expired by the meal date does not cover it', () => {
    const meals = [{ recipe: recipe('a', ['2 eggs']), date: '2026-12-10' }]
    const pantry = [{ name: 'Eggs', expiresOn: '2026-12-09' }]
    expect(groceryAdditions({ meals, pantry, list: SHOPPING, items: [] })).toMatchObject({ lines: ['2 eggs'] })
    expect(groceryAdditions({ meals, pantry: [{ name: 'Eggs', expiresOn: '2026-12-10' }], list: SHOPPING, items: [] })).toMatchObject({ lines: [] })
  })

  it('no meals gives an empty list', () => {
    expect(run({ recipes: [] })).toEqual({ ok: true, additions: [], lines: [], skipped: [] })
  })
})

describe('staples', () => {
  const r = recipe('a', ['1 tbsp olive oil', '1 tsp salt', '2 chicken breasts'])

  it('a staple is never added, and is reported as skipped', () => {
    const res = run({ recipes: [r], staples: ['Olive oil', 'Salt'] })
    expect(res).toMatchObject({
      ok: true,
      lines: ['2 chicken breasts'],
      skipped: [
        { key: 'olive oil', reason: 'staple' },
        { key: 'salt', reason: 'staple' },
      ],
    })
  })

  it('a staple follows the pantry coverage rule: salt does not cover kosher salt', () => {
    expect(lines({ recipes: [recipe('a', ['1 tsp kosher salt'])], staples: ['salt'] })).toEqual(['1 tsp kosher salt'])
  })

  it('a staple does not take part in the merge, so the other amounts are unchanged', () => {
    expect(lines({ recipes: [recipe('a', ['1 cup flour']), recipe('b', ['2 tbsp sugar'])], staples: ['flour'] })).toEqual(['2 tbsp sugar'])
  })

  it('blank and odd staple names are ignored', () => {
    expect(lines({ recipes: [recipe('a', ['2 eggs'])], staples: ['', '  ', 5 as never] })).toEqual(['2 eggs'])
  })
})

describe('scaling by servings', () => {
  it.each([
    ['doubles for a household twice the servings', 4, 2, ['4 eggs', '4 cups flour']],
    ['halves for a smaller household', 1, 2, ['1 egg', '1 cup flour']],
    ['unknown household size: as written', undefined, 2, ['2 eggs', '2 cups flour']],
    ['null household size: as written', null, 2, ['2 eggs', '2 cups flour']],
    ['household size 0: as written', 0, 2, ['2 eggs', '2 cups flour']],
    ['recipe without servings: as written', 4, null, ['2 eggs', '2 cups flour']],
    ['recipe servings 0: as written', 4, 0, ['2 eggs', '2 cups flour']],
  ])('%s', (_name, householdSize, servings, expected) => {
    const r = recipe('a', ['2 eggs', '2 cups flour'], servings)
    expect(lines({ recipes: [r], householdSize })).toEqual(expected)
  })

  it('scales each recipe by its own servings before merging', () => {
    const a = recipe('a', ['1 cup flour'], 2) // x2
    const b = recipe('b', ['1 cup flour'], 4) // x1
    expect(lines({ recipes: [a, b], householdSize: 4 })).toEqual(['3 cups flour'])
  })

  it('rounds counts up to whole units after scaling', () => {
    expect(lines({ recipes: [recipe('a', ['3 eggs'], 2)], householdSize: 3 })).toEqual(['5 eggs'])
  })
})

describe('unparseable and optional lines', () => {
  it('skips lines with no ingredient, blank lines and optional lines, and still returns the rest', () => {
    const r = recipe('a', ['1 lb and 4 oz', '!!!', '', '   ', 'basil, optional', '2 onions'])
    expect(lines({ recipes: [r] })).toEqual(['2 onions'])
  })

  it('a recipe of only unparseable lines gives an empty list', () => {
    expect(lines({ recipes: [recipe('a', ['!!!', '1 lb and 4 oz'])] })).toEqual([])
  })

  it('does not throw on non-string lines or a recipe with no ingredients', () => {
    const odd = { id: 'x', title: 'x', ingredients: [null, 4, '1 onion'] } as unknown as PlannerRecipe
    const none = { id: 'y', title: 'y' } as unknown as PlannerRecipe
    expect(lines({ recipes: [odd, none] })).toEqual(['1 onion'])
  })
})

describe('the target list', () => {
  const r = recipe('a', ['2 eggs'])

  it.each([
    ['todo', 'todo'],
    ['other', 'other'],
  ])('a %s list gives a typed error and nothing to add', (list_type, listType) => {
    const res = run({ recipes: [r], list: { id: 'l', list_type } })
    expect(res).toMatchObject({ ok: false, error: { code: 'list_not_shopping', listType } })
    expect(res).not.toHaveProperty('lines')
  })

  it('an unknown list type is not a shopping list', () => {
    expect(run({ recipes: [r], list: { list_type: 'wishlist' } })).toMatchObject({
      ok: false,
      error: { code: 'list_not_shopping', listType: null },
    })
  })

  it('a missing list gives list_missing', () => {
    expect(run({ recipes: [r], list: null })).toMatchObject({ ok: false, error: { code: 'list_missing' } })
    expect(run({ recipes: [r], list: undefined })).toMatchObject({ ok: false, error: { code: 'list_missing' } })
  })

  it('the wrong type is an error even when there is nothing to add', () => {
    expect(run({ recipes: [], list: { list_type: 'todo' } })).toMatchObject({ ok: false })
  })

  it('a list with no type (made before v3) is a shopping list', () => {
    expect(run({ recipes: [r], list: { id: 'old' } })).toMatchObject({ ok: true, lines: ['2 eggs'] })
    expect(run({ recipes: [r], list: { list_type: null } })).toMatchObject({ ok: true })
  })
})

describe('items already on the list', () => {
  const r = recipe('a', ['2 cups flour', '3 eggs', '1 can diced tomatoes'])

  it.each([
    ['plain name', item('Flour'), '2 cups flour'],
    ['with an amount', item('1 cup flour'), '2 cups flour'],
    ['different case and plural', item('EGGS'), '3 eggs'],
    ['with a note', item('3 eggs, large'), '3 eggs'],
  ])('an unchecked item (%s) blocks the same ingredient', (_name, existing, blocked) => {
    const res = run({ recipes: [r], items: [existing] })
    expect(res.ok && res.lines).not.toContain(blocked)
    expect(res.ok && res.lines).toHaveLength(2)
    expect(res).toMatchObject({ ok: true, skipped: [{ reason: 'on_list' }] })
  })

  it('leaves the rest of the recipe to be added', () => {
    expect(lines({ recipes: [r], items: [item('flour'), item('eggs')] })).toEqual(['1 can diced tomatoes'])
  })

  it('a checked item (already bought) does not block a new line', () => {
    expect(lines({ recipes: [r], items: [item('flour', true), item('eggs')] })).toEqual(['1 can diced tomatoes', '2 cups flour'])
  })

  it('does not confuse diced tomatoes with tomatoes', () => {
    expect(lines({ recipes: [r], items: [item('tomatoes')] })).toContain('1 can diced tomatoes')
  })

  it('ignores list items with no ingredient name', () => {
    expect(lines({ recipes: [recipe('a', ['2 eggs'])], items: [item(''), item('!!!'), item('   ')] })).toEqual(['2 eggs'])
  })

  it('blocks every amount of a key that could not merge', () => {
    expect(lines({ recipes: [recipe('a', ['1 cup rice']), recipe('b', ['1 package rice'])], items: [item('rice')] })).toEqual([])
  })
})

describe('never adds a duplicate', () => {
  it('is idempotent: applying the result and running again adds nothing', () => {
    const recipes = [recipe('a', ['1 cup flour', '2 eggs', '1 cup rice']), recipe('b', ['2 tbsp flour', '1 package rice', '1 onion'])]
    const first = run({ recipes })
    expect(first.ok && first.lines.length).toBeGreaterThan(0)
    const items = (first.ok ? first.lines : []).map((text) => item(text))
    expect(run({ recipes, items })).toEqual({
      ok: true,
      additions: [],
      lines: [],
      skipped: expect.arrayContaining([expect.objectContaining({ reason: 'on_list' })]),
    })
  })

  it('never returns two lines with the same text', () => {
    const res = run({ recipes: [recipe('a', ['2 eggs']), recipe('b', ['2 eggs']), recipe('c', ['an egg'])] })
    expect(res.ok && res.lines).toEqual(['5 eggs'])
    expect(new Set(res.ok && res.lines).size).toBe(res.ok && res.lines.length)
  })

  it('the same meal twice is merged, not listed twice', () => {
    const r = recipe('a', ['1 cup flour'])
    expect(lines({ recipes: [r, r] })).toEqual(['2 cups flour'])
  })
})

describe('agrees with planMeals', () => {
  it('gives the shopping list of the plan for a plan with no staples and an empty list', () => {
    const recipes = [
      recipe('a', ['1 cup flour', '2 eggs', '2-3 cloves garlic', '1 can diced tomatoes'], 2),
      recipe('b', ['2 tbsp flour', '4 cups stock', '1 lb beef']),
    ]
    const pantry = [{ name: 'Garlic' }]
    const plan = planMeals({ recipes, pantry, startDate: '2026-12-07', endDate: '2026-12-08', slots: ['dinner'], householdSize: 4, seed: 7 })
    const meals = plan.slots.map((s) => ({ recipe: recipes.find((r) => r.id === s.recipeId)!, date: s.date }))
    expect(meals).toHaveLength(2)
    const res = groceryAdditions({ meals, pantry, householdSize: 4, list: SHOPPING, items: [] })
    expect(res.ok && res.lines).toEqual(plan.shoppingList.flatMap((i) => i.lines))
    expect(buildShoppingList).toBeTypeOf('function')
  })
})
