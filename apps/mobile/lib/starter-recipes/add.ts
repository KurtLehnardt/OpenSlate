/**
 * Saving the chosen starter recipes (issue #531), one after the other, each the way the recipe form saves one.
 */
import { canonicalizeSelection } from '../chips'
import { ingredientsFromText, splitLines } from '../recipe-form'
import { titleKey } from './selection'
import type { StarterRecipe } from './types'

/** What the recipe form would hand to the save for this recipe, typed in line by line. */
export function starterInput(recipe: StarterRecipe, tagOptions: readonly string[]) {
  return {
    title: recipe.title.trim(),
    description: recipe.description,
    source_url: null,
    ingredients: ingredientsFromText(recipe.ingredients.join('\n')),
    instructions: splitLines(recipe.instructions.join('\n')),
    // Chip spelling, so 'dinner' and 'Dinner' never become two tags.
    tags: canonicalizeSelection(recipe.tags, tagOptions),
    source: 'manual',
  }
}

export interface AddResult {
  added: number
  /** How many there were to add: the chosen ones that were not there yet. */
  total: number
  /** What stopped it, or null when all were added. */
  error: unknown
}

// One add at a time in the whole app: a second tap, or the screen opened again while it runs, adds nothing.
let running = false

/**
 * Adds the recipes whose title is not there yet. The titles are read now, not taken from the screen, so that a recipe
 * that was saved a moment ago (before a failure, or by sync) is not saved twice. Null when an add is running already.
 */
export async function addStarterRecipes(
  recipes: readonly StarterRecipe[],
  existingTitles: () => Promise<readonly string[]>,
  save: (recipe: StarterRecipe) => Promise<unknown>,
): Promise<AddResult | null> {
  if (running) return null
  running = true
  let added = 0
  let total = recipes.length
  try {
    const have = new Set((await existingTitles()).map(titleKey))
    const rest = recipes.filter((recipe) => !have.has(titleKey(recipe.title)))
    total = rest.length
    for (const recipe of rest) {
      await save(recipe)
      added++
    }
    return { added, total, error: null }
  } catch (error) {
    return { added, total, error: error ?? new Error('unknown') }
  } finally {
    running = false
  }
}
