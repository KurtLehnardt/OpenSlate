/**
 * The starter recipes themselves (issue #531): the ingredient parser reads every line, the food rules know what is in
 * each recipe (written down below, so a changed line has to be looked at), the tags are true and the steps and the
 * lines name the same foods.
 */
import { describe, expect, it } from 'vitest'
import {
  COMMON_RECIPE_TAGS,
  isSectionHeader,
  normalizeIngredientName,
  parseIngredientLine,
  singularizeWord,
} from '@skylite/shared'
import { checkRecipe } from '../recipe-ideas/food-check'
import { ingredientsFromText, ingredientsToText, splitLines } from '../recipe-form'
import { STARTER_RECIPES, type StarterRecipe } from './data'

const ALLERGENS = ['dairy', 'egg', 'gluten', 'tree nut', 'peanut', 'fish', 'shellfish', 'soy', 'sesame'] as const
type Allergen = (typeof ALLERGENS)[number]

/** What the food rules must find in each recipe: the allergens, and the strictest diet it fits. */
const EXPECTED: Record<string, { allergens: Allergen[]; diet: 'vegan' | 'vegetarian' | 'meat or fish' }> = {
  'Fluffy pancakes': { allergens: ['dairy', 'egg', 'gluten'], diet: 'vegetarian' },
  'German pancakes': { allergens: ['dairy', 'egg', 'gluten'], diet: 'vegetarian' },
  'Dinner rolls': { allergens: ['dairy', 'egg', 'gluten'], diet: 'vegetarian' },
  'Overnight oats': { allergens: ['dairy', 'gluten', 'tree nut'], diet: 'vegetarian' },
  'Veggie egg cups': { allergens: ['dairy', 'egg'], diet: 'vegetarian' },
  'Roast beef with vegetables': { allergens: [], diet: 'meat or fish' },
  'Beef and broccoli with rice': { allergens: ['gluten', 'soy'], diet: 'meat or fish' },
  'Beef pasta bake': { allergens: ['dairy', 'gluten'], diet: 'meat or fish' },
  'Sheet-pan chicken with vegetables': { allergens: [], diet: 'meat or fish' },
  'Chicken burrito bowls': { allergens: ['dairy'], diet: 'meat or fish' },
  'Turkey chili': { allergens: [], diet: 'meat or fish' },
  'Greek chicken bowls': { allergens: ['dairy'], diet: 'meat or fish' },
  'Baked salmon with green beans': { allergens: ['dairy', 'fish'], diet: 'meat or fish' },
  'Spinach soufflé': { allergens: ['dairy', 'egg', 'gluten'], diet: 'vegetarian' },
  'Lentil soup': { allergens: [], diet: 'vegan' },
  'Black bean and sweet potato bowls': { allergens: [], diet: 'vegan' },
}

const DAY = '2026-12-01'
const planner = (r: StarterRecipe) => ({ id: r.title, title: r.title, ingredients: [...r.ingredients], tags: [...r.tags] })
/** Whether the food rules leave the recipe out. 'other_meal' means the food itself is fine. */
function leftOut(r: StarterRecipe, rules: Parameters<typeof checkRecipe>[3]): boolean {
  const { refused } = checkRecipe(planner(r), 'dinner', DAY, rules)
  expect(refused).not.toBe('unchecked')
  return refused === 'unsuitable'
}

/** The words of a text, singular, so that "potatoes" in a line meets "potato" in a step. */
const words = (text: string): string[] => (text.toLowerCase().match(/\p{L}+/gu) ?? []).map(singularizeWord)
/** The food of a line: the last word of its name ("boneless skinless chicken thighs" is a thigh). */
const foodOf = (line: string): string => words(normalizeIngredientName(parseIngredientLine(line).item)).at(-1)!
/** Cuts and shapes that a step calls by the animal or the food instead. */
const SAID_AS: Record<string, string[]> = {
  thigh: ['chicken'],
  breast: ['chicken'],
  roast: ['beef'],
  floret: ['broccoli'],
  stalk: ['celery'],
  wedge: ['lemon', 'lime'],
  fillet: ['salmon'],
}
const saidIn = (food: string, said: ReadonlySet<string>) => said.has(food) || (SAID_AS[food] ?? []).some((w) => said.has(w))
/** A food word in a step that a line carries under another word. */
const SAID_AS_LINE: Record<string, string[]> = { beef: ['steak'] }
/** Words that in a step are mostly something a cook does ("roast for 10 minutes"), or a part of a food that is listed ("lemon juice"). */
const NOT_A_FOOD = new Set(['roast', 'juice'])

describe('the set', () => {
  it('has 16 recipes with different titles, among them the ones that were asked for', () => {
    expect(STARTER_RECIPES).toHaveLength(16)
    const titles = STARTER_RECIPES.map((r) => r.title)
    expect(new Set(titles.map((t) => t.toLowerCase())).size).toBe(16)
    expect(titles).toEqual(expect.arrayContaining(['Fluffy pancakes', 'German pancakes', 'Dinner rolls', 'Roast beef with vegetables', 'Spinach soufflé']))
    expect([...titles].sort()).toEqual(Object.keys(EXPECTED).sort())
  })

  it('has breakfast, lunch and dinner, and at least three vegetarian recipes', () => {
    for (const slot of ['Breakfast', 'Lunch', 'Dinner'] as const) {
      expect(STARTER_RECIPES.filter((r) => r.tags.includes(slot)).length, slot).toBeGreaterThanOrEqual(4)
    }
    expect(STARTER_RECIPES.filter((r) => r.tags.includes('Vegetarian')).length).toBeGreaterThanOrEqual(3)
  })
})

describe.each(STARTER_RECIPES.map((r) => [r.title, r] as const))('%s', (title, recipe) => {
  const expected = EXPECTED[title]
  const steps = recipe.instructions.join(' ')

  it('is saved by the recipe form as it is written', () => {
    expect(splitLines(recipe.ingredients.join('\n'))).toEqual([...recipe.ingredients])
    expect(splitLines(recipe.instructions.join('\n'))).toEqual([...recipe.instructions])
    expect(ingredientsToText(ingredientsFromText(recipe.ingredients.join('\n')))).toBe(recipe.ingredients.join('\n'))
    expect(recipe.title).toBe(recipe.title.trim())
    expect(recipe.description).toMatch(/serves 4|Makes 12/i)
    expect(recipe.description).toMatch(/minutes|hour/)
    expect(recipe.instructions.length).toBeGreaterThanOrEqual(4)
  })

  it('has no line that the ingredient parser cannot read', () => {
    for (const line of recipe.ingredients) {
      const parsed = parseIngredientLine(line)
      expect(isSectionHeader(line), line).toBe(false)
      expect(normalizeIngredientName(parsed.item), line).not.toBe('')
      expect(parsed.quantity, line).toBeGreaterThan(0)
    }
  })

  it('is known to the food rules', () => {
    const found = ALLERGENS.filter((allergen) => leftOut(recipe, { excludeIngredients: [allergen] }))
    expect(found).toEqual(ALLERGENS.filter((a) => expected.allergens.includes(a)))
    expect(leftOut(recipe, { dietaryRestrictions: ['vegetarian'] })).toBe(expected.diet === 'meat or fish')
    expect(leftOut(recipe, { dietaryRestrictions: ['vegan'] })).toBe(expected.diet !== 'vegan')
  })

  it('has only common tags, and the diet and speed tags are true', () => {
    for (const tag of recipe.tags) expect(COMMON_RECIPE_TAGS).toContain(tag)
    expect(new Set(recipe.tags).size).toBe(recipe.tags.length)
    expect(recipe.tags.includes('Vegetarian')).toBe(expected.diet !== 'meat or fish')
    expect(recipe.tags.includes('Vegan')).toBe(expected.diet === 'vegan')
    // Labels decide that (broth, oats, soy sauce), so no starter recipe claims it.
    expect(recipe.tags).not.toContain('Gluten-free')
    const minutes = Number(recipe.description.match(/About (\d+) minutes/)?.[1])
    if (recipe.tags.includes('Quick')) expect(minutes).toBeLessThan(30)
  })

  it('uses every listed ingredient in a step', () => {
    const said = new Set(words(steps))
    const unused = recipe.ingredients.filter((line) => !saidIn(foodOf(line), said))
    expect(unused).toEqual([])
  })

  it('lists every food that a step names', () => {
    // Every word for a food in any starter recipe: a step may only name the ones its own lines have.
    const foods = new Set(STARTER_RECIPES.flatMap((r) => r.ingredients.map(foodOf)))
    const listed = new Set(recipe.ingredients.flatMap(words))
    const missing = words(steps).filter((w) => foods.has(w) && !NOT_A_FOOD.has(w) && !listed.has(w) && !(SAID_AS_LINE[w] ?? []).some((l) => listed.has(l)))
    expect(missing).toEqual([])
  })

  it('names each temperature in °F', () => {
    for (const degrees of steps.match(/\d+°\S?/g) ?? []) expect(degrees).toMatch(/°F$/)
  })
})
