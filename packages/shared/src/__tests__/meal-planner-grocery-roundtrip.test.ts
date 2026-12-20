import { describe, expect, it } from 'vitest'
import { buildShoppingList, ingredientMatchKey, shoppingSources, type PlannerRecipe, type ShoppingItem } from '../index'
import { realIngredientLines } from './fixtures/ingredient-lines'

const LINES = realIngredientLines()

/** Chunks of recipes, so each recipe is a realistic size and the same line also gets merged with others. */
function recipesOf(lines: readonly string[], per = 8): PlannerRecipe[] {
  const out: PlannerRecipe[] = []
  for (let i = 0; i < lines.length; i += per) out.push({ id: `r${i}`, title: `R${i}`, ingredients: lines.slice(i, i + per), servings: 2 })
  return out
}

/** Every line of every item, with the item. */
function everyLine(items: readonly ShoppingItem[]): Array<{ text: string; item: ShoppingItem }> {
  return items.flatMap((item) => item.lines.map((text) => ({ text, item })))
}

describe('shopping list lines read back as the same ingredient', () => {
  it('has a large corpus', () => {
    expect(LINES.length).toBeGreaterThan(10_000)
  })

  // Household sizes change the amount, so the plural form changes: 1 -> "1 tofu", 3 -> "3 tofus".
  it.each([null, 1, 2, 3, 7])('ingredientMatchKey(line) === key for every line (household %s)', (hh) => {
    const bad: string[] = []
    let checked = 0
    for (const recipe of recipesOf(LINES)) {
      for (const { text, item } of everyLine(buildShoppingList(shoppingSources([{ recipe }], [], hh)))) {
        checked++
        if (ingredientMatchKey(text) !== item.key) bad.push(`${JSON.stringify(text)} -> ${JSON.stringify(ingredientMatchKey(text))}, key ${JSON.stringify(item.key)}`)
      }
    }
    expect(checked).toBeGreaterThan(10_000)
    expect(bad.slice(0, 20)).toEqual([])
  })

  it('also holds when many recipes merge into one list', () => {
    const items = buildShoppingList(shoppingSources(recipesOf(LINES, 40).map((recipe) => ({ recipe })), [], 3))
    const bad = everyLine(items).filter(({ text, item }) => ingredientMatchKey(text) !== item.key).map(({ text }) => text)
    expect(bad.slice(0, 20)).toEqual([])
  })

  it('names the cases that used to fail: tofu, pierogy, a counted block of tofu', () => {
    const lines = (ing: string[], hh: number) =>
      buildShoppingList(shoppingSources([{ recipe: { id: 'a', title: 'A', ingredients: ing, servings: 1 } }], [], hh)).flatMap((i) => i.lines)
    for (const ing of [['2 tofu'], ['2 block tofu'], ['2 pierogy'], ['2 blocks tofu'], ['3 pierogi']]) {
      for (const text of lines(ing, 1)) expect(ingredientMatchKey(text)).toBe(ingredientMatchKey(ing[0]))
    }
  })
})
