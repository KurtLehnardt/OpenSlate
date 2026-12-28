import { normalizeIngredientName } from '../ingredients'

/**
 * "What can I make?" (docs/specs/recipe-ideas.md 5.2): whether an ingredient somebody chose is
 * close to an ingredient of a recipe that it does not cover. "chicken" does not cover "chicken
 * thighs" (the pantry rule, `pantryCoversIngredient`), but it is close: all its words occur in the
 * longer name. A close match counts half and never counts as "you have"; `suggestMeals` sees to
 * that. It plays no part in allergies or diets (eligibility.ts).
 */

/** A word that makes another product: "chicken" is not "chicken broth". In match-key form (singular). */
const PRODUCT_WORDS: ReadonlySet<string> = new Set([
  'broth', 'stock', 'paste', 'sauce', 'powder', 'vinegar', 'syrup', 'starch', 'flour', 'oil', 'juice', 'extract', 'seed',
])

/** With a plant name, these are another product: "milk" is not "coconut milk", "butter" is not "peanut butter". */
const DAIRY_WORDS: readonly string[] = ['milk', 'butter', 'cream']

const PLANT_WORDS: ReadonlySet<string> = new Set([
  'almond', 'apple', 'cacao', 'cashew', 'coconut', 'cocoa', 'flax', 'hazelnut', 'hemp', 'macadamia', 'nut', 'oat', 'pea',
  'peanut', 'pecan', 'pistachio', 'plant', 'pumpkin', 'rice', 'sesame', 'shea', 'soy', 'soya', 'sunflower', 'walnut',
])

/** The words of a name's match key: singular, without prep and size words. */
const wordsOf = (name: string): string[] => normalizeIngredientName(name).split(/[ -]+/).filter(Boolean)

function close(chosen: readonly string[], ingredient: ReadonlySet<string>): boolean {
  if (chosen.length === 0 || !chosen.every((w) => ingredient.has(w))) return false
  for (const word of ingredient) if (PRODUCT_WORDS.has(word) && !chosen.includes(word)) return false
  const plants = [...ingredient].filter((w) => PLANT_WORDS.has(w))
  if (plants.length === 0) return true
  // "coconut milk": both words must have been said.
  return DAIRY_WORDS.every((dairy) => !ingredient.has(dairy) || (chosen.includes(dairy) && plants.every((p) => chosen.includes(p))))
}

/**
 * A `closeMatch` for `suggestMeals` that keeps the words of each name: it is asked about the same
 * names for every recipe. Keep one for as long as the screen lives.
 */
export function createCloseMatch(): (chosen: string, ingredient: string) => boolean {
  const kept = new Map<string, string[]>()
  const sets = new Map<string, Set<string>>()
  const words = (name: string) => {
    let found = kept.get(name)
    if (found === undefined) kept.set(name, (found = wordsOf(name)))
    return found
  }
  return (chosen, ingredient) => {
    let set = sets.get(ingredient)
    if (set === undefined) sets.set(ingredient, (set = new Set(words(ingredient))))
    return close(words(chosen), set)
  }
}

/** `createCloseMatch` for one question. */
export function isCloseMatch(chosen: string, ingredient: string): boolean {
  return close(wordsOf(chosen), new Set(wordsOf(ingredient)))
}
