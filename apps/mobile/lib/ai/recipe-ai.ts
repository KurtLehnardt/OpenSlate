/**
 * What a provider is asked for when it writes a new recipe (docs/specs/recipe-ideas.md, 5.5 and 9.2). Pure: the request
 * and its preview. The request itself is lib/recipe-ideas/new-recipe.ts, for every writer, and so is the check of the
 * answer (`checkGeneratedRecipe`).
 */
import { namedRules, type FoodConstraints, type NamedRules } from '@skylite/shared'
import { chosenFoods } from '../recipe-ideas/food-check'
import { previewOf, type RequestPreview } from './consent'
import { buildRecipePayload, promptFor } from './payload'
import { providerOf, type Receiver, type RecipePayload } from './types'

export interface RecipeSourceData {
  /** The ingredients somebody chose. */
  chosen: readonly string[]
  /** What somebody said they don't have. For this recipe these are foods to leave out, so they are sent as such. */
  missing: readonly string[]
  /** The family's food settings as they are stored (`rulesForCheck`), not by name: which names go out is decided here. */
  rules: FoodConstraints
  wish: string
}

/**
 * The family's rules by name, as far as a provider may see them. The tags to skip are not among them: people type them
 * freely, so one can hold a person's name, and neither the consent nor PRIVACY.md speaks of them. They stay on the
 * device, where the check of the answer uses all rules.
 */
export const rulesForProvider = (rules: FoodConstraints): NamedRules => namedRules({ ...rules, excludeTags: [] })

/** The one way to a payload for a provider. It takes the stored rules, so no caller can hand over a tag by mistake. Throws when the rules cannot be read. */
export function recipeRequest({ chosen, missing, rules, wish }: RecipeSourceData): RecipePayload {
  const { leaveOut, diets } = rulesForProvider(rules)
  return buildRecipePayload({ use: chosenFoods(chosen, rules).use, leaveOut: [...leaveOut, ...missing], diets, wish })
}

/**
 * The whole text of the request, made by the code that makes the real one. Null when it cannot be sent: a food to leave
 * out or a diet does not fit into it whole, or no chosen ingredient is left after cleaning.
 */
export function recipePreview(payload: RecipePayload, to: Receiver): RequestPreview | null {
  if (payload.use.length === 0) return null
  try {
    return previewOf('To write a new recipe', promptFor('recipe', payload, providerOf(to)))
  } catch {
    return null
  }
}
