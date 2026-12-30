/**
 * What the family's food settings say of leftovers, and the leftovers as the screens show them
 * (docs/specs/recipe-ideas.md 3.3). Pure.
 *
 * A pantry item keeps no link to a recipe. So the warning of a dish is found again by its name: leftovers are warned of
 * as a recipe with the same title is. That recipe may not be what was eaten (takeout of the same name), or not in the
 * form it had then. So a title can add a warning and never clears one: without one, nobody knows, and a family with food
 * rules is told so.
 */
import type { PantryItemRecord, RecipeRecord } from '../db/rows'
import { recipeDietProblem } from '../meal-plan/diet-check'
import { hasFoodRules, storedFoodRules } from './food-check'
import { dishOf, leftoverName, offeredLeftovers, titleKey, useByText } from './leftovers'

export type LeftoverRecipe = Pick<RecipeRecord, 'id' | 'title' | 'ingredients' | 'tags'>

export const LEFTOVERS_NOT_KNOWN = 'Ingredients not known'

/**
 * The warning of leftovers, or of a meal planned from them, by its title. Without a period, as the diet warnings of a
 * dish are written. Null when there is nothing to warn of.
 */
export function leftoverProblem(title: string, recipes: Iterable<LeftoverRecipe>, householdSettings: unknown): string | null {
  const wanted = new Set([titleKey(title), titleKey(dishOf(title))])
  for (const recipe of recipes) {
    if (!wanted.has(titleKey(recipe.title))) continue
    const problem = recipeDietProblem(recipe, householdSettings)
    if (problem !== null) return problem
  }
  return hasFoodRules(storedFoodRules(householdSettings)) ? LEFTOVERS_NOT_KNOWN : null
}

/** One line of leftovers as Meals, Today and "What can I make?" show it. */
export interface Leftover {
  /** The pantry item's id. */
  id: string
  item: PantryItemRecord
  /** "Beef stew". */
  dish: string
  /** The title of the meal that "Plan it" writes: "Beef stew (leftovers)". */
  mealTitle: string
  /** "Leftovers: Beef stew". */
  title: string
  /** "Use by Saturday." */
  useBy: string
  /** "Possibly contains peanuts." or "Ingredients not known.": to read before planning the dish. */
  problem: string | null
}

export interface LeftoverSources {
  pantry: readonly PantryItemRecord[]
  recipes: readonly LeftoverRecipe[]
  settings: unknown
  today: string
  /** The day of the meal they are offered for. */
  date: string
  /** Titles of the meals that are planned from them already, by `titleKey`. */
  planned?: ReadonlySet<string>
}

export function leftoversFor({ pantry, recipes, settings, today, date, planned }: LeftoverSources): Leftover[] {
  return offeredLeftovers(pantry, date, planned).map((item) => {
    const dish = dishOf(item.name)
    const mealTitle = leftoverName(item.name)
    const problem = leftoverProblem(mealTitle, recipes, settings)
    return {
      id: item.id,
      item,
      dish,
      mealTitle,
      title: `Leftovers: ${dish}`,
      useBy: useByText(item.expires_on!, today),
      problem: problem === null ? null : `${problem}.`,
    }
  })
}

/** What VoiceOver reads for leftovers. `notes`: what the family must know as well. */
export const leftoverLabel = (leftover: Pick<Leftover, 'title' | 'useBy' | 'problem'>, ...notes: (string | null)[]): string =>
  [`${leftover.title}.`, leftover.useBy, leftover.problem, ...notes].filter(Boolean).join(' ')
