import { parseRecipeText } from '../../recipe-import'
import { generateRecipes, RECIPES } from './meal-planner-fixtures'
import { RECIPE_FIXTURES } from './recipe-text'

/** Tricky names: plural-looking singulars, uncountables, irregular plurals, foreign words, -y and -o endings. */
const TRICKY_NAMES = [
  'tofu', 'firm tofu', 'pierogi', 'pierogy', 'pierogies', 'baby bok choy', 'bok choy', 'edamame', 'quinoa', 'hummus', 'couscous', 'asparagus',
  'molasses', 'swiss chard', 'brussels sprouts', 'grits', 'oats', 'tomato', 'potato', 'mango', 'avocado', 'leaf spinach', 'bay leaves',
  'half and half', 'loaf bread', 'sourdough loaf', 'berry', 'strawberry', 'cherry tomato', 'chili', 'chilies', 'chile peppers', 'jalapeno',
  'radish', 'cactus', 'fish', 'sheep cheese', 'series', 'bass', 'rice', 'sushi rice', 'kimchi', 'miso', 'tempeh', 'seitan', 'paneer', 'ghee',
  'naan', 'pita', 'tortilla', 'ramen', 'udon', 'gnocchi', 'ravioli', 'tortellini', 'cannoli', 'biscotti', 'panko', 'dashi', 'mochi', 'wasabi',
  'orzo', 'penne', 'spaghetti', 'macaroni', 'noodles', 'lentils', 'chickpeas', 'peas', 'beans', 'greens', 'collard greens', 'chives', 'scallions',
  'knife-cut noodles', 'sun-dried tomatoes', 'half-and-half', 'one-pot sauce', 'egg whites', 'egg yolks', 'eggs', 'sweet potatoes', 'yams',
  'peaches', 'pears', 'cookies', 'brownies', 'calories', 'ties', 'toes', 'shoes', 'does', 'bus', 'gas', 'lens', 'swiss', 'chess', 'watercress',
  'sloes', 'quiches', 'ganaches', 'dishes', 'boxes', 'buzz', 'lox', 'hops', 'cress', 'jus', 'anise', 'pastis', 'harissa',
]
const AMOUNTS = ['1', '2', '3', '12', '1/2', '1 1/2', '2-3']
const UNITS = ['', 'cup', 'cups', 'tbsp', 'can', 'block', 'package', 'clove', 'bunch', 'lb', 'g', 'pinch']

function crossProduct(names: readonly string[]): string[] {
  const out: string[] = []
  for (const name of names) for (const a of AMOUNTS) for (const u of UNITS) out.push(`${a} ${u} ${name}`.replace(/\s+/g, ' '))
  return out
}

/**
 * Many real recipe lines, for property tests of the ingredient parser and the
 * grocery list: the planner fixtures, 2000 generated recipes, the ingredient
 * sections of the recipe-import text fixtures, and tricky names crossed with
 * amounts and units. Deterministic and de-duplicated.
 */
export function realIngredientLines(): string[] {
  const lines = new Set<string>()
  for (const r of [...RECIPES, ...generateRecipes(2000, 3)]) for (const l of r.ingredients) lines.add(l)
  for (const f of RECIPE_FIXTURES) for (const l of parseRecipeText(f.text).ingredients) lines.add(typeof l === 'string' ? l : l.item)
  for (const l of crossProduct(TRICKY_NAMES)) lines.add(l)
  return [...lines].filter((l) => l.trim() !== '')
}
