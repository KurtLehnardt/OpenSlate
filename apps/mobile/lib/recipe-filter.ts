/**
 * Pure helpers behind the "All recipes" manager (app/recipe/index.tsx).
 * No react-native import, so they stay unit-testable under plain node.
 */
import { distinctOptions, sameOption } from './chips'

export interface FilterableRecipe {
  title: string
  description?: string | null
  tags?: ReadonlyArray<string> | null
}

/** Distinct tags across all recipes (first spelling wins), alphabetical and case-insensitive. */
export function recipeTagOptions(recipes: ReadonlyArray<Pick<FilterableRecipe, 'tags'>>): string[] {
  return distinctOptions(recipes.flatMap((r) => r.tags ?? [])).sort((a, b) =>
    a.localeCompare(b, 'en', { sensitivity: 'base' }),
  )
}

/**
 * Recipes matching the search text and every selected tag, order preserved.
 * Search is case-insensitive over title, description and tags; every
 * whitespace-separated word must appear somewhere. Tag filtering is AND (a
 * recipe must carry all selected tags) and case-insensitive. A blank search
 * and no tags returns every recipe.
 */
export function filterRecipes<T extends FilterableRecipe>(
  recipes: readonly T[],
  search: string,
  selectedTags: readonly string[],
): T[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  return recipes.filter((recipe) => {
    const tags = recipe.tags ?? []
    if (!selectedTags.every((sel) => tags.some((t) => sameOption(t, sel)))) return false
    if (words.length === 0) return true
    const haystack = [recipe.title, recipe.description ?? '', ...tags].join('\n').toLowerCase()
    return words.every((w) => haystack.includes(w))
  })
}
