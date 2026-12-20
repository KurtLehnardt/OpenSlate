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
  for (const f of RECIPE_FIXTURES) for (const l of parseRecipeText(f.text).ingredients) lines.add(l)
  for (const l of crossProduct(TRICKY_NAMES)) lines.add(l)
  return [...lines].filter((l) => l.trim() !== '')
}

/**
 * Lines of the review of PR #158. HEADINGS are section headings typed into an ingredient list (markup, "for ...", a phrase that is never food).
 * INGREDIENT lines must never be taken for one: bare words, "Word:", bullets, lines with amounts, and a few lines with nothing to read.
 */
export const REVIEW_HEADINGS: readonly string[] = [
  'Optional:', 'To serve:', 'For the cake', 'For frying', 'For greasing', 'For the kids', 'For dusting', 'For a crowd', 'for the pan',
  'Ingredients', 'Assembly', 'To garnish', 'For serving', 'For the sauce:', 'for the sauce:', 'For the dough', 'For the crust', 'For the peanut sauce:',
  'To serve', 'To finish', 'Dry ingredients:', 'Wet ingredients', 'Optional toppings:', 'FOR THE SAUCE:',
  // markup
  '**Sauce**', '**Sauce:**', '**For the sauce:**', '## Sauce', '# Dough', '### Topping', '-- Sauce --', '--Sauce', '=== Dough ===', '__Dressing__', '~~Glaze~~',
  '- **Sauce**', '  **Frosting**  ',
]
export const REVIEW_INGREDIENT_LINES: readonly string[] = [
  // bare words
  'Sauce', 'sauce', 'Dressing', 'Topping', 'Filling', 'Frosting', 'Icing', 'Glaze', 'Dough', 'Crust', 'Batter', 'Marinade', 'Toppings', 'Garnish', 'ICING', 'GLAZE',
  // bullets are not markup
  '- Dressing', '* Sauce', '• Sauce', '  Sauce  ',
  // a colon alone is not a heading
  'Salt:', 'Pepper:', 'Cheese:', 'Eggs:', 'Water:', 'Butter:', 'Salt and pepper:', 'Frosting:', 'Icing:', 'Dough:', 'Sauce:', 'Marinade:', 'Crust:', 'Topping:', 'Cake:', 'soy sauce:', 'SAUCE:',
  // the 38 that were always ingredients
  'Garnish: parsley', '1 cup Sauce:', 'Sauce.', 'Dressing (store-bought)', 'Frosting, store-bought', 'Store-bought frosting', 'Pizza dough', 'Pie crust', 'Salad dressing',
  'Ranch dressing', 'Hot sauce', 'Fish sauce', 'BBQ sauce', 'Fortune cookies', 'Forbidden rice', 'Cooking spray', 'Gravy', 'Pesto', 'Salsa', 'Broth', 'Syrup', 'Sprinkles',
  'Streusel', 'Crumble', 'Crumb topping', 'Whipped topping', 'Cool Whip topping', 'Glaze: 1 cup powdered sugar', 'Icing sugar', 'Sauce for dipping', 'Dipping sauce',
  'To taste: salt', 'Salt, to taste', 'Lemon wedges, to serve', 'Glaze (optional)', 'Topping (optional)', 'Dressing, optional',
  // amounts
  '1 cup sauce', '2 tbsp dressing', 'tomato sauce', 'soy sauce', 'salt', 'flour', '1 lb beef', 'for the crust: 2 cups flour', '2 cups flour, for dusting', 'Sauce 2 tbsp',
  'butter, for greasing', 'Fish sauce dressing:', 'Egg wash:', '**2 cups flour**', '## 1 cup sauce',
  // nothing to read
  '', '   ', '-', '---', '#', '##', ':', '1.', '**', '****', '-- --', 'half-and-half', 'for', 'for ', 'for 2 tbsp', 'forbidden rice',
]

