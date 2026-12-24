import { ingredientMatchKey, planMeals, type PlannerRecipe } from '@skylite/shared'
import { realIngredientLines, REVIEW_HEADINGS, REVIEW_INGREDIENT_LINES } from '../../../../packages/shared/src/__tests__/fixtures/ingredient-lines'
import { describe, expect, it } from 'vitest'
import { groceryAdditions, type GroceryInput, type GroceryResult } from './grocery'
import { perfBudget } from '../testing/perf-budget'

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
    expect(res).toEqual({ ok: true, additions: [], lines: [], skipped: [], unparseable: [], headings: [] })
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
    expect(run({ recipes: [] })).toEqual({ ok: true, additions: [], lines: [], skipped: [], unparseable: [], headings: [] })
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

describe('unparseable lines and section headings', () => {
  it('lists lines that name no ingredient, once per recipe, and does not add them', () => {
    const a = recipe('a', ['1 lb and 4 oz', '2 onions', '!!!', '1 lb and 4 oz'])
    const res = run({ recipes: [a, a, recipe('b', ['!!!'])] })
    expect(res).toMatchObject({
      ok: true,
      lines: ['4 onions'],
      unparseable: [
        { recipeId: 'a', line: '1 lb and 4 oz' },
        { recipeId: 'a', line: '!!!' },
        { recipeId: 'b', line: '!!!' },
      ],
    })
  })

  it.each(['For the sauce:', 'for the sauce', '**Dough**', '-- Topping --', 'To serve', '## Marinade', 'For the crust', 'For frying'])(
    'the heading %j never becomes a list line, is not unparseable, and is listed as a heading',
    (heading) => {
      const res = run({ recipes: [recipe('a', [heading, '2 onions', 'For the sauce:'])] })
      expect(res).toMatchObject({ ok: true, lines: ['2 onions'], unparseable: [] })
      expect(res.ok && res.headings.map((h) => h.line)).toEqual(heading === 'For the sauce:' ? ['For the sauce:'] : [heading, 'For the sauce:'])
      expect(res.ok && res.headings.every((h) => h.recipeId === 'a')).toBe(true)
    }
  )

  it('lists each heading once per recipe', () => {
    const a = recipe('a', ['For the sauce:', '1 onion'])
    const res = run({ recipes: [a, a, recipe('b', ['For the sauce:', '1 onion'])] })
    expect(res.ok && res.headings).toEqual([
      { recipeId: 'a', line: 'For the sauce:' },
      { recipeId: 'b', line: 'For the sauce:' },
    ])
  })

  it.each(['Sauce', 'Dressing', 'Frosting', 'Dough', 'Glaze', 'Icing', 'Crust', 'Batter', 'Marinade', '- Dressing', '* Sauce'])(
    'the bare word %j is an ingredient and is bought',
    (word) => {
      const res = run({ recipes: [recipe('a', [word])] })
      expect(res).toMatchObject({ ok: true, headings: [], unparseable: [] })
      expect(res.ok && res.lines).toHaveLength(1)
    }
  )

  it.each([['Salt:', 'Salt'], ['Eggs:', 'Eggs'], ['Butter:', 'Butter'], ['Water:', 'Water'], ['Cheese:', 'Cheese']])('%j is an ingredient with the colon dropped', (line, text) => {
    const res = run({ recipes: [recipe('a', [line])] })
    expect(res).toMatchObject({ ok: true, lines: [text], headings: [] })
  })

  it('a pantry item covers a bare ingredient word, and a staple too', () => {
    expect(run({ recipes: [recipe('a', ['Dressing', 'Frosting'])], pantry: [{ name: 'Dressing' }], staples: ['Frosting'] })).toMatchObject({ lines: [] })
  })

  it('never silently drops a line of the review: every ingredient line is bought or reported, no heading is bought', () => {
    for (const line of REVIEW_INGREDIENT_LINES) {
      const res = run({ recipes: [recipe('a', [line])] })
      if (!res.ok) throw new Error('unexpected error')
      if (line.trim() === '' || !/\p{L}/u.test(line)) continue // nothing to read: skipped like a blank line
      if (/optional/i.test(line)) continue // optional lines are never shopped, by design
      expect(res.headings, JSON.stringify(line)).toEqual([])
      expect(res.additions.length + res.unparseable.length, JSON.stringify(line)).toBeGreaterThanOrEqual(1)
    }
    for (const line of REVIEW_HEADINGS) {
      const res = run({ recipes: [recipe('a', [line, '1 onion'])] })
      expect(res, JSON.stringify(line)).toMatchObject({ ok: true, lines: ['1 onion'], unparseable: [], headings: [{ recipeId: 'a', line }] })
    }
  })

  it('a real sauce ingredient is still bought', () => {
    expect(lines({ recipes: [recipe('a', ['1 cup tomato sauce', 'For the sauce:', '2 tbsp hot sauce'])] })).toEqual(['2 tbsp hot sauce', '1 cup tomato sauce'])
  })

  it('no unparseable lines gives an empty array', () => {
    expect(run({ recipes: [recipe('a', ['2 onions'])] })).toMatchObject({ unparseable: [] })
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
    const got = res.ok ? res.lines : []
    expect(got).not.toContain(blocked)
    expect(got).toHaveLength(2)
    expect(res).toMatchObject({ ok: true, skipped: [{ reason: 'on_list', existing: [existing.text] }] })
  })

  it('leaves the rest of the recipe to be added', () => {
    expect(lines({ recipes: [r], items: [item('flour'), item('eggs')] })).toEqual(['1 can diced tomatoes'])
  })

  it.each([
    ['list says less than needed', [item('2 cups flour')], [recipe('a', ['3 cups flour'])], ['3 cups flour'], ['2 cups flour']],
    ['needs merged over two recipes', [item('2 cups flour')], [recipe('a', ['2 cups flour']), recipe('b', ['1 cup flour'])], ['3 cups flour'], ['2 cups flour']],
    ['an unquantified list item', [item('flour')], [recipe('a', ['3 cups flour'])], ['3 cups flour'], ['flour']],
    ['two list items for one ingredient', [item('1 cup flour'), item('Flour, sifted')], [recipe('a', ['3 cups flour'])], ['3 cups flour'], ['1 cup flour', 'Flour, sifted']],
    ['list says more than needed', [item('5 cups flour')], [recipe('a', ['3 cups flour'])], ['3 cups flour'], ['5 cups flour']],
    ['amounts that cannot merge', [item('rice')], [recipe('a', ['1 cup rice']), recipe('b', ['1 package rice'])], ['1 cup rice', '1 package rice'], ['rice']],
  ])('a shortfall is reported, not lost: %s', (_name, items, recipes, needed, existing) => {
    const res = run({ recipes, items })
    expect(res).toMatchObject({ ok: true, additions: [], lines: [], skipped: [{ key: expect.any(String), reason: 'on_list', needed, existing }] })
  })

  it('does not top up the existing item', () => {
    const res = run({ recipes: [recipe('a', ['3 cups flour'])], items: [item('2 cups flour')] })
    expect(res.ok && res.additions).toEqual([])
  })

  it('a staple skip carries no needed or existing', () => {
    const res = run({ recipes: [recipe('a', ['1 tsp salt'])], staples: ['salt'] })
    expect(res.ok && res.skipped).toEqual([{ key: 'salt', name: 'salt', reason: 'staple' }])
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
    expect(first.ok ? first.lines.length : 0).toBeGreaterThan(0)
    const items = (first.ok ? first.lines : []).map((text) => item(text))
    expect(run({ recipes, items })).toEqual({
      ok: true,
      additions: [],
      lines: [],
      skipped: expect.arrayContaining([expect.objectContaining({ reason: 'on_list' })]),
      unparseable: [],
      headings: [],
    })
  })

  it('never returns two lines with the same text', () => {
    const res = run({ recipes: [recipe('a', ['2 eggs']), recipe('b', ['2 eggs']), recipe('c', ['an egg'])] })
    const got = res.ok ? res.lines : []
    expect(got).toEqual(['5 eggs'])
    expect(new Set(got).size).toBe(got.length)
  })

  it('the same meal twice is merged, not listed twice', () => {
    const r = recipe('a', ['1 cup flour'])
    expect(lines({ recipes: [r, r] })).toEqual(['2 cups flour'])
  })
})

describe('idempotent over many real recipe lines', () => {
  const LINES = realIngredientLines()
  const chunks = (per: number): PlannerRecipe[] => {
    const out: PlannerRecipe[] = []
    for (let i = 0; i < LINES.length; i += per) out.push(recipe(`r${i}`, LINES.slice(i, i + per), 2))
    return out
  }

  it.each([
    ['small recipes, household 4', 8, 4],
    ['small recipes, household as written', 8, null],
    ['one huge merged list, household 3', 400, 3],
  ])('%s: the second run adds nothing', (_name, per, householdSize) => {
    const recipes = chunks(per)
    const meals = recipes.map((r) => ({ recipe: r }))
    const first = groceryAdditions({ meals, pantry: [], householdSize, list: SHOPPING, items: [] })
    if (!first.ok) throw new Error('first run failed')
    expect(LINES.length).toBeGreaterThan(10_000)
    expect(first.lines.length).toBeGreaterThan(1000)
    // Put the lines on the list exactly as P6 will: one unchecked item per line.
    const items = first.lines.map((text) => item(text))
    const second = groceryAdditions({ meals, pantry: [], householdSize, list: SHOPPING, items })
    expect(second).toMatchObject({ ok: true, additions: [], lines: [] })
    // And with another household size: the key decides, not the amount.
    const third = groceryAdditions({ meals, pantry: [], householdSize: 9, list: SHOPPING, items })
    expect(third).toMatchObject({ ok: true, additions: [], lines: [] })
  }, perfBudget(30_000))

  it('every list line reads back as its own key', () => {
    const first = groceryAdditions({ meals: chunks(8).map((r) => ({ recipe: r })), pantry: [], householdSize: 3, list: SHOPPING, items: [] })
    if (!first.ok) throw new Error('first run failed')
    const bad = first.additions.filter((a) => ingredientMatchKey(a.text) !== a.key).map((a) => a.text)
    expect(bad.slice(0, 20)).toEqual([])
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
    expect(res.ok ? res.lines : null).toEqual(plan.shoppingList.flatMap((i) => i.lines))
  })
})
