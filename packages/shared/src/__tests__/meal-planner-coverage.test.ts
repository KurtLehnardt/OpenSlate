import { describe, expect, it } from 'vitest'
import { buildShoppingList, planMeals, shoppingSources, type PlannerRecipe } from '../index'

const pasta: PlannerRecipe = {
  id: 'pasta',
  title: 'Pasta',
  servings: 2,
  ingredients: ['1 cup flour', '2 eggs', '1 can diced tomatoes', '2-3 cloves garlic', 'basil, optional', '!!!', ''],
}
const soup: PlannerRecipe = { id: 'soup', title: 'Soup', ingredients: ['2 tbsp flour', '4 cups stock'] }

describe('shoppingSources', () => {
  it('gives the same shopping list as planMeals for the same meals', () => {
    const pantry = [{ name: 'Garlic' }]
    const plan = planMeals({
      recipes: [pasta],
      pantry,
      startDate: '2026-12-09',
      endDate: '2026-12-09',
      slots: ['dinner'],
      householdSize: 4,
      seed: 1,
    })
    expect(plan.slots[0].recipeId).toBe('pasta')
    const mine = buildShoppingList(shoppingSources([{ recipe: pasta, date: '2026-12-09' }], pantry, 4))
    expect(mine).toEqual(plan.shoppingList)
    expect(mine.flatMap((i) => i.lines)).toEqual(['2 cans diced tomatoes', '4 eggs', '2 cups flour'])
  })

  it('merges unit-aware across recipes: 1 cup + 2 tbsp is 1 1/8 cups', () => {
    const items = buildShoppingList(
      shoppingSources([{ recipe: { ...pasta, servings: null } }, { recipe: soup }], [], null),
    )
    expect(items.find((i) => i.key === 'flour')?.lines).toEqual(['1 1/8 cups flour'])
  })

  it('scales only when the recipe has servings and the household size is known', () => {
    const scale = (hh: number | null | undefined, r: PlannerRecipe) => shoppingSources([{ recipe: r }], [], hh)[0].scale
    expect(scale(4, pasta)).toBe(2)
    expect(scale(4, soup)).toBe(1)
    expect(scale(undefined, pasta)).toBe(1)
    expect(scale(0, pasta)).toBe(1)
    expect(scale(Number.NaN, pasta)).toBe(1)
  })

  it('skips optional and unparseable lines', () => {
    const [s] = shoppingSources([{ recipe: pasta }], [], null)
    expect(s.coverage.missing.map((m) => m.key)).toEqual(['flour', 'egg', 'diced tomato', 'garlic'])
    expect(s.coverage.unparseable).toEqual(['!!!'])
  })

  it('section headings are not ingredients: not missing, not unparseable, listed as headings', () => {
    const r: PlannerRecipe = { id: 'h', title: 'H', ingredients: ['For the sauce:', '1 cup flour', '**Dough**', '-- Topping --', '2 eggs', 'To serve', 'For the dough', '## Glaze'] }
    const [s] = shoppingSources([{ recipe: r }], [], null)
    expect(s.coverage.missing.map((m) => m.key)).toEqual(['flour', 'egg'])
    expect(s.coverage.unparseable).toEqual([])
    expect(s.coverage.headings).toEqual(['For the sauce:', '**Dough**', '-- Topping --', 'To serve', 'For the dough', '## Glaze'])
    expect(buildShoppingList([s]).flatMap((i) => i.lines)).toEqual(['2 eggs', '1 cup flour'])
  })

  it('bare Sauce, Dressing, Frosting and Salt: are ingredients, and are bought', () => {
    const r: PlannerRecipe = { id: 'b', title: 'B', ingredients: ['Sauce', 'Dressing', 'Frosting', 'Dough', 'Glaze', 'Icing', 'Crust', 'Batter', 'Marinade', '- Dressing', '* Sauce', 'Salt:', 'Eggs:', 'Butter:', 'Water:', 'Cheese:'] }
    const [s] = shoppingSources([{ recipe: r }], [], null)
    expect(s.coverage.headings).toEqual([])
    expect([...new Set(s.coverage.missing.map((m) => m.key))].sort()).toEqual(['batter', 'butter', 'cheese', 'crust', 'dough', 'dressing', 'egg', 'frosting', 'glaze', 'icing', 'marinade', 'salt', 'sauce', 'water'])
    const lines = buildShoppingList([s]).flatMap((i) => i.lines)
    expect(lines).toContain('Salt')
    expect(lines).toContain('Eggs')
    expect(lines.some((l) => l.includes(':'))).toBe(false)
  })

  it('a pantry item covers a bare ingredient word that used to look like a heading', () => {
    const r: PlannerRecipe = { id: 'b', title: 'B', ingredients: ['Dressing', 'Salt:'] }
    expect(shoppingSources([{ recipe: r }], [{ name: 'Dressing' }, { name: 'Salt' }], null)[0].coverage.missing).toEqual([])
  })

  it('treats a pantry item as expired only on a date after it expires', () => {
    const pantry = [{ name: 'Eggs', expiresOn: '2026-12-10' }]
    const missingKeys = (date?: string) => shoppingSources([{ recipe: pasta, date }], pantry, null)[0].coverage.missing.map((m) => m.key)
    expect(missingKeys('2026-12-10')).not.toContain('egg')
    expect(missingKeys('2026-12-11')).toContain('egg')
    expect(missingKeys()).not.toContain('egg')
    expect(missingKeys('not a date')).not.toContain('egg')
  })

  it('does not throw on odd input', () => {
    const odd = { id: 'x', title: 'X', ingredients: [1, null, 'salt'] } as unknown as PlannerRecipe
    expect(() => shoppingSources([{ recipe: odd }, { recipe: undefined as never }], undefined as never, null)).not.toThrow()
  })

  it.each([null, undefined, 5, 'x', {}])('skips a request that is %j', (bad) => {
    const out = shoppingSources([bad as never, { recipe: soup }, bad as never], [], null)
    expect(out.map((s) => s.coverage.recipeId)).toEqual(['soup'])
  })

  it('a requests value that is not an array gives no sources', () => {
    expect(shoppingSources(null as never, [], null)).toEqual([])
    expect(shoppingSources(undefined as never, [], null)).toEqual([])
  })

  // Words that are also properties of every object.
  it.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf', 'isPrototypeOf'])('an ingredient called %s does not throw and is bought as written', (word) => {
    const lines = [word, `2 ${word}`, `1 cup ${word}`, `3 ${word} flour`, `2 ${word}s, chopped`]
    const recipe: PlannerRecipe = { id: 'p', title: 'P', ingredients: lines }
    const items = buildShoppingList(shoppingSources([{ recipe }], [{ name: word }, { name: 'Flour' }], 4))
    expect(Array.isArray(items)).toBe(true)
    for (const i of items) {
      expect(typeof i.key).toBe('string')
      expect(i.lines.every((l) => typeof l === 'string')).toBe(true)
    }
    expect(() => planMeals({ recipes: [recipe], pantry: [], startDate: '2026-12-09', endDate: '2026-12-09', slots: ['dinner'], householdSize: 4, seed: 1 })).not.toThrow()
  })
})

describe('headings are still read by the ingredient exclusion', () => {
  const plan = (recipes: PlannerRecipe[], excludeIngredients: string[]) =>
    planMeals({ recipes, pantry: [], startDate: '2026-12-09', endDate: '2026-12-09', slots: ['dinner'], householdSize: 2, seed: 1, constraints: { excludeIngredients } })

  it.each([
    ['fish', ['8 oz rice noodles', 'Fish sauce dressing:', '2 tbsp nam pla']],
    ['peanut', ['8 oz rice noodles', 'For the peanut sauce:', '2 tbsp soy sauce']],
    ['egg', ['2 cups flour', 'Egg wash:', '1 tbsp milk']],
    // headings proper (markup, "for ..."): skipped for coverage and shopping, still scanned for exclusion
    ['fish', ['8 oz rice noodles', '**Fish sauce dressing**', '2 tbsp rice vinegar']],
    ['peanut', ['8 oz rice noodles', '## Peanut sauce', '2 tbsp soy sauce']],
    ['egg', ['2 cups flour', '-- Egg wash --', '1 tbsp milk']],
    ['shellfish', ['1 cup rice', 'For the shrimp topping', '1 tbsp oil']],
    ['dairy', ['1 cup rice', 'For the cheese sauce:', '1 tbsp oil']],
    ['gluten', ['1 cup rice', '**Soy sauce glaze**', '1 tbsp oil']],
    ['sesame', ['1 cup rice', 'For the tahini dressing:', '1 tbsp oil']],
  ])('excluding %s removes a recipe whose only mention is in %j', (term, ingredients) => {
    const p = plan([{ id: 'x', title: 'Noodle bowl', ingredients }], [term])
    expect(p.excluded.map((e) => e.recipeId)).toEqual(['x'])
    expect(p.slots[0].recipeId).toBeNull()
  })

  it('a heading that does not mention the term does not exclude, and is not shopped', () => {
    const p = plan([{ id: 'x', title: 'Noodle bowl', ingredients: ['8 oz rice noodles', 'For the sauce:', '2 tbsp rice vinegar'] }], ['peanut'])
    expect(p.excluded).toEqual([])
    expect(p.slots[0].recipeId).toBe('x')
    expect(p.slots[0].coverage?.headings).toEqual(['For the sauce:'])
    expect(p.shoppingList.map((i) => i.key)).toEqual(['rice noodle', 'rice vinegar'])
  })

  it('"X-free" in a heading still counts as safe, as in any other line', () => {
    const p = plan([{ id: 'x', title: 'Bowl', ingredients: ['1 cup rice', 'For the gluten-free sauce:', '1 tbsp oil'] }], ['gluten'])
    expect(p.excluded).toEqual([])
  })
})
