/**
 * What a provider is asked for when it writes a new recipe (docs/specs/recipe-ideas.md, 5.5 and 9.2). Pure: the request
 * and its preview. The request itself is lib/recipe-ideas/new-recipe.ts, for every writer, and so is the check of the
 * answer (`checkGeneratedRecipe`).
 */
import type { NamedRules } from '@skylite/shared'
import { previewOf, type RequestPreview } from './consent'
import { buildRecipePayload, promptFor } from './payload'
import type { RecipePayload } from './types'

export interface RecipeSourceData {
  /** The ingredients somebody chose. */
  chosen: readonly string[]
  /** What somebody said they don't have. For this recipe these are foods to leave out, so they are sent as such. */
  missing: readonly string[]
  /** The family's food settings by name (`namedRules`). */
  rules: NamedRules
  wish: string
}

export const recipeRequest = ({ chosen, missing, rules, wish }: RecipeSourceData): RecipePayload =>
  buildRecipePayload({ use: chosen, leaveOut: [...rules.leaveOut, ...missing], diets: rules.diets, wish })

/**
 * The whole text of the request, made by the code that makes the real one. Null when it cannot be sent: a food to leave
 * out or a diet does not fit into it whole, or no chosen ingredient is left after cleaning.
 */
export function recipePreview(payload: RecipePayload): RequestPreview | null {
  if (payload.use.length === 0) return null
  try {
    return previewOf('To write a new recipe', promptFor('recipe', payload))
  } catch {
    return null
  }
}
