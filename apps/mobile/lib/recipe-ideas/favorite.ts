/**
 * The heart on a recipe (docs/specs/recipe-ideas.md, PR 1). A favorite is a recipe
 * that carries the tag `Favorite`, in any letter case, so it needs no column, no
 * migration and no new sync shape: backups, sync and older app versions keep it
 * like every other tag. Tags are compared as the planner compares them
 * (normalizeTag: case and surrounding spaces ignored).
 */
import { normalizeTag } from '@skylite/shared'
import type { Repos } from '../db/repos/types'
import type { RecipeRecord } from '../db/rows'

export const FAVORITE_TAG = 'Favorite'

const isFavoriteTag = (tag: string) => normalizeTag(tag) === 'favorite'

export const isFavorite = (tags: readonly string[] | null | undefined): boolean => !!tags?.some(isFavoriteTag)

/** `tags` with the heart on or off. The other tags, and an existing spelling of the heart, stay as they are. */
export function withFavorite(tags: readonly string[], favorite: boolean): string[] {
  if (!favorite) return tags.filter((t) => !isFavoriteTag(t))
  return isFavorite(tags) ? [...tags] : [...tags, FAVORITE_TAG]
}

/**
 * Flips the heart of a recipe as it is stored now, not as a screen drew it, so
 * two quick taps end where they began. Returns the stored recipe, or null when it
 * no longer exists. It writes the whole recipe row, like every recipe edit.
 */
export function toggleFavorite(repos: Repos, recipeId: string): Promise<RecipeRecord | null> {
  return repos.tx(async (r) => {
    const recipe = await r.recipes.get(recipeId)
    if (!recipe) return null
    return r.recipes.update(recipeId, { tags: withFavorite(recipe.tags, !isFavorite(recipe.tags)) })
  })
}
