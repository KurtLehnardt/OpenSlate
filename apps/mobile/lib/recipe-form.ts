import type { RecipeIngredient } from '@openslate/shared'

/** One entry per non-empty line; surrounding whitespace trimmed. */
export function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
}

/** Free-text ingredient lines -> stored ingredients (the whole line is the item). */
export function ingredientsFromText(text: string): RecipeIngredient[] {
  return splitLines(text).map((item) => ({ item, quantity: '', unit: '' }))
}

/** Stored ingredients -> one editable line each ("2 cups flour"). */
export function ingredientsToText(ingredients: readonly RecipeIngredient[]): string {
  return ingredients
    .map((i) => [i.quantity, i.unit, i.item].filter(Boolean).join(' '))
    .filter(Boolean)
    .join('\n')
}
