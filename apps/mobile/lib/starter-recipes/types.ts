import type { CommonRecipeTag } from '@skylite/shared'

/** A starter recipe in the shape the recipe form takes it: one ingredient and one step per line. */
export interface StarterRecipe {
  title: string
  /** Servings and time are said here: the recipe format has no field for them. */
  description: string
  tags: readonly CommonRecipeTag[]
  ingredients: readonly string[]
  instructions: readonly string[]
}
