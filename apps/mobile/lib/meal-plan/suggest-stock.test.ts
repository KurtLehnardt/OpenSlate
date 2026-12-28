/**
 * The number under a suggestion is the number on the recipe screen: "You have 7 of 9
 * ingredients." must not become "6 of 9" after a tap (docs/specs/recipe-ideas.md, section 4.5).
 */
import { describe, expect, it } from 'vitest'
import { suggestMeals } from '@skylite/shared'
import type { RecipeRecord } from '../db/rows'
import { toPlannerRecipe } from './apply'
import { markRecipeStock, stockLabel } from './recipe-stock'

const TODAY = '2026-10-14'
const FOODS = [
  'chicken thighs', 'rice', 'onion', 'garlic', 'carrots', 'spinach', 'lemon', 'salt', 'black pepper', 'olive oil', 'butter', 'eggs', 'milk', 'cheddar cheese', 'ground cumin',
  'fresh parsley', 'kosher salt', 'diced tomatoes', 'tomatoes', 'large eggs', 'water', 'scallions', 'brown sugar', 'half and half', 'soy sauce',
]
const FORMS = [(f: string) => `2 cups ${f}`, (f: string) => `1 lb ${f}, chopped`, (f: string) => f, (f: string) => `${f}, optional`, (f: string) => `1 tbsp ${f} or margarine`, (f: string) => `3 large ${f}`]
const ODD = ['For the sauce:', '!!!', '', 'to taste']

/** Deterministic: the same recipes in every run. */
function generator(seed: number) {
  let s = seed
  const next = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
  return { chance: (p: number) => next() < p, pick: <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)] }
}

describe('the counts of a suggestion', () => {
  it('are those of markRecipeStock for 400 generated recipes and pantries', () => {
    let different = 0
    for (let n = 0; n < 400; n++) {
      const { chance, pick } = generator(n + 1)
      const stored = Array.from({ length: 1 + (n % 12) }, () => {
        const line = chance(0.1) ? pick(ODD) : pick(FORMS)(pick(FOODS))
        // A recipe row holds objects, or strings from an older import.
        if (chance(0.2)) return line
        return chance(0.3) ? { item: pick(FOODS), quantity: '2', unit: 'cups' } : { item: line, quantity: '', unit: '' }
      })
      const recipe = { id: 'r', title: 'Dish', tags: [], ingredients: stored as RecipeRecord['ingredients'] }
      const pantry = [
        // Enough other food for the pantry to be in use.
        ...['one', 'two', 'three', 'four', 'five'].map((x) => ({ name: `filler ${x}`, expiresOn: null })),
        ...FOODS.filter(() => chance(0.4)).map((name) => ({ name, expiresOn: pick([null, null, '2026-10-13', TODAY, '2026-10-20']) })),
      ]
      const staples = FOODS.filter(() => chance(0.2))
      const screen = markRecipeStock({ recipe, pantry, staples, date: TODAY })
      const [idea] = suggestMeals({ today: TODAY, recipes: [toPlannerRecipe(recipe)], pantry, staples, constraints: {} }).ideas
      const total = screen.inPantry + screen.missing
      expect(idea.stock, JSON.stringify({ stored, pantry, staples })).toEqual(total === 0 ? null : { have: screen.inPantry, total })
      if (total > 0 && screen.missing > 0 && screen.inPantry > 0) different++
    }
    expect(different).toBeGreaterThan(200)
  })

  it('are those of markRecipeStock with chosen ingredients, as the recipe opened from "What can I make?" counts them', () => {
    let fromChosen = 0
    for (let n = 0; n < 400; n++) {
      const { chance, pick } = generator(n + 1000)
      const stored = Array.from({ length: 2 + (n % 10) }, () => ({ item: pick(FORMS)(pick(FOODS)), quantity: '', unit: '' }))
      const recipe = { id: 'r', title: 'Dish', tags: [], ingredients: stored as RecipeRecord['ingredients'] }
      const pantry = FOODS.filter(() => chance(0.2)).map((name) => ({ name, expiresOn: pick([null, '2026-10-13', '2026-10-20']) }))
      const staples = FOODS.filter(() => chance(0.1))
      const chosen = FOODS.filter(() => chance(0.3))
      const screen = markRecipeStock({ recipe, pantry, staples, chosen, date: TODAY })
      const [idea] = suggestMeals({ today: TODAY, recipes: [toPlannerRecipe(recipe)], pantry, staples, chosen, anyMeal: true, constraints: {} }).ideas
      if (!idea) continue // uses none of the chosen ingredients: not listed
      expect(idea.stock, JSON.stringify({ stored, pantry, staples, chosen })).toEqual({ have: screen.inPantry, total: screen.inPantry + screen.missing })
      if ([...screen.lines.values()].some((l) => l.via === 'chosen')) fromChosen++
    }
    expect(fromChosen).toBeGreaterThan(200)
  })

  it('calls what only the chosen list covers "you have", and leaves the pantry and the staples their words', () => {
    const recipe = { id: 'r', title: 'Dish', tags: [], ingredients: ['2 eggs', 'salt', 'rice', 'parsley, optional', 'leeks'] as unknown as RecipeRecord['ingredients'] }
    const pantry = [{ name: 'rice', expiresOn: null }, { name: 'eggs', expiresOn: '2026-10-13' }]
    const stock = markRecipeStock({ recipe, pantry, staples: ['salt'], chosen: ['eggs', 'salt', 'rice', 'parsley'], date: TODAY })
    expect(Object.fromEntries([...stock.lines].map(([line, mark]) => [line, stockLabel(mark)]))).toEqual({
      '2 eggs': 'you have',
      salt: 'staple',
      rice: 'in pantry',
      'parsley, optional': 'you have',
      leeks: 'missing',
    })
  })

  it('differ in one line: "salt and pepper" with both on hand, which the recipe screen calls missing', () => {
    const recipe = { id: 'r', title: 'Dish', tags: [], ingredients: ['salt and pepper', '1 lb beef'] as unknown as RecipeRecord['ingredients'] }
    const pantry = ['beef', 'one', 'two', 'three', 'four'].map((name) => ({ name, expiresOn: null }))
    const staples = ['salt', 'black pepper']
    const { inPantry, missing } = markRecipeStock({ recipe, pantry, staples, date: TODAY })
    const [idea] = suggestMeals({ today: TODAY, recipes: [toPlannerRecipe(recipe)], pantry, staples, constraints: {} }).ideas
    expect([inPantry, missing, idea.stock]).toEqual([1, 1, { have: 2, total: 2 }])
  })
})
