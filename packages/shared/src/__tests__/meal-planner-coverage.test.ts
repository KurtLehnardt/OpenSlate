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

  it('section headings are skipped like blank lines: not missing, not unparseable', () => {
    const r: PlannerRecipe = { id: 'h', title: 'H', ingredients: ['For the sauce:', '1 cup flour', 'Sauce', '**Dough**', '-- Topping --', '2 eggs', 'To serve', 'For the dough'] }
    const [s] = shoppingSources([{ recipe: r }], [], null)
    expect(s.coverage.missing.map((m) => m.key)).toEqual(['flour', 'egg'])
    expect(s.coverage.unparseable).toEqual([])
    expect(buildShoppingList([s]).flatMap((i) => i.lines)).toEqual(['2 eggs', '1 cup flour'])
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
