/**
 * Pure helpers behind the "All recipes" manager (app/recipe/index.tsx).
 * No react-native import, so they stay unit-testable under plain node.
 */
import { distinctOptions, sameOption } from './chips'

export interface FilterableRecipe {
  title: string
  description?: string | null
  tags?: ReadonlyArray<string> | null
  /** Stored as a JSON array (or its string form); only each entry's `item` text is searched. */
  ingredients?: unknown
}

/** Lowercase, accents stripped (NFD, combining marks removed), for matching. */
function fold(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

function ingredientItems(raw: unknown): string[] {
  let parsed = raw
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw)
    } catch {
      return []
    }
  }
  if (!Array.isArray(parsed)) return []
  return parsed.flatMap((entry) =>
    entry && typeof entry === 'object' && typeof (entry as { item?: unknown }).item === 'string'
      ? [(entry as { item: string }).item]
      : [],
  )
}

/**
 * The selected tags that still exist in `options` (case-insensitive), so a tag
 * whose last recipe was deleted stops filtering. Returns `selected` itself when
 * nothing was dropped, so it is safe to compare by reference.
 */
export function activeTagSelection(selected: readonly string[], options: readonly string[]): readonly string[] {
  const kept = selected.filter((t) => options.some((o) => sameOption(o, t)))
  return kept.length === selected.length ? selected : kept
}

/** Distinct tags across all recipes (first spelling wins), alphabetical and case-insensitive. */
export function recipeTagOptions(recipes: ReadonlyArray<Pick<FilterableRecipe, 'tags'>>): string[] {
  return distinctOptions(recipes.flatMap((r) => r.tags ?? [])).sort((a, b) =>
    a.localeCompare(b, 'en', { sensitivity: 'base' }),
  )
}

/**
 * Recipes matching the search text and every selected tag, order preserved.
 * Search is case-insensitive and accent-insensitive over title, description,
 * tags and ingredient text; every whitespace-separated word must appear
 * somewhere. Tag filtering is AND (a
 * recipe must carry all selected tags) and case-insensitive. A blank search
 * and no tags returns every recipe.
 */
export function filterRecipes<T extends FilterableRecipe>(
  recipes: readonly T[],
  search: string,
  selectedTags: readonly string[],
): T[] {
  const words = fold(search).split(/\s+/).filter(Boolean)
  return recipes.filter((recipe) => {
    const tags = recipe.tags ?? []
    if (!selectedTags.every((sel) => tags.some((t) => sameOption(t, sel)))) return false
    if (words.length === 0) return true
    const haystack = fold(
      [recipe.title, recipe.description ?? '', ...tags, ...ingredientItems(recipe.ingredients)].join('\n'),
    )
    return words.every((w) => haystack.includes(w))
  })
}
