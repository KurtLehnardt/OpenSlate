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
 * Turns the heart of a recipe on or off, from the tags stored now (not the ones
 * a screen drew), and returns the stored recipe. Null when it no longer exists.
 */
export function setFavorite(repos: Repos, recipeId: string, favorite: boolean): Promise<RecipeRecord | null> {
  return repos.tx(async (r) => {
    const recipe = await r.recipes.get(recipeId)
    if (!recipe || isFavorite(recipe.tags) === favorite) return recipe
    return r.recipes.update(recipeId, { tags: withFavorite(recipe.tags, favorite) })
  })
}
