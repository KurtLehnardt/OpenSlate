import type { RecipeIngredient } from '@skylite/shared'

/** One entry per non-empty line; surrounding whitespace trimmed. */
export function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
}

/** Comma- or newline-separated tags, trimmed, empties dropped, duplicates (case-insensitive) removed. */
export function parseTags(text: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of text.split(/[,\n]/)) {
    const tag = raw.trim()
    const key = tag.toLowerCase()
    if (!tag || seen.has(key)) continue
    seen.add(key)
    out.push(tag)
  }
  return out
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
