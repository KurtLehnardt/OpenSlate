/**
 * "What can I make?" (docs/specs/recipe-ideas.md 5.2): from the rows of the app to the ideas of `suggestMeals`, in steps
 * that pieces.ts runs. Pure, as suggestions.ts is for "Suggested for tonight".
 */
import { startSuggestMeals, type SuggestCache, type SuggestInput, type SuggestResult, type VersionedRecipe } from '@skylite/shared'
import type { PantryItemRecord } from '../db/rows'
import { unreadableEntries } from '../meal-plan/apply'
import { foodCheck, leftOutFoods, MAX_IDEAS } from './chosen'
import { mealHistorySteps, type MealHistoryRows } from './history'
import { ideaStock, stillOnHand } from './stock'
import { historyThrough, ideaRecipe, type FoodSettings, type IdeaRecipe } from './suggestions'

export interface ChosenSources {
  chosen: readonly string[]
  /** "You said you don't have": not on hand for this search, whatever the pantry says. */
  missing?: readonly string[]
  /** Minutes since midnight in the household's timezone. */
  minute: number
  today: string
  recipes: readonly IdeaRecipe[]
  pantry: readonly PantryItemRecord[]
  history: MealHistoryRows
  food: FoodSettings
  /** "Never suggest" (kv ideas.never). */
  never: readonly string[]
  /** "Not tonight" (kv ideas.dismissed), as far as it holds today. */
  dismissed: readonly string[]
}

export interface ChosenCaches {
  /** The one that also serves the names that typing suggests, so that a line is read once. */
  ideas: SuggestCache
  /** For `foodCheck`, whose recipes are not the family's. */
  check: SuggestCache
  closeMatch: NonNullable<SuggestInput['closeMatch']>
}

export interface ChosenResult {
  value: SuggestResult
  /** Chosen ingredients that the food settings leave out themselves. */
  leftOutFoods: string[]
}

/** Stands for an ingredient entry that cannot be read: the engine counts it as such a line, so the recipe is never "Ready to cook". */
const UNREADABLE_LINE = '2 cups'

/** Recipes read between two looks at the clock. */
const RECIPES_A_STEP = 4

export function* chosenSteps(sources: ChosenSources, caches: ChosenCaches): Generator<undefined, ChosenResult> {
  const { chosen, today, food } = sources
  const history = yield* mealHistorySteps({ ...sources.history, today, through: historyThrough(today, food.constraints.noRepeatDays), recipes: sources.recipes })
  const recipes: VersionedRecipe[] = []
  for (const recipe of sources.recipes) {
    const read = ideaRecipe(recipe)
    const unread = Array<string>(unreadableEntries(recipe.ingredients)).fill(UNREADABLE_LINE)
    recipes.push({ ...read, ingredients: [...read.ingredients, ...unread] })
    if (recipes.length % RECIPES_A_STEP === 0) yield
  }
  const job = startSuggestMeals(
    {
      recipes,
      ...ideaStock(sources.pantry, food.staples, stillOnHand(sources.missing ?? [], chosen)),
      today,
      minuteOfDay: sources.minute,
      history,
      constraints: { ...food.constraints, excludeRecipeIds: sources.never },
      preferredCuisines: food.cuisines,
      dismissedRecipeIds: sources.dismissed,
      chosen,
      closeMatch: caches.closeMatch,
      anyMeal: true,
      limit: MAX_IDEAS,
    },
    caches.ideas,
  )
  while (job.step()) yield
  const check = startSuggestMeals(foodCheck(chosen, food.constraints, today), caches.check)
  while (check.step()) yield
  return { value: job.result()!, leftOutFoods: leftOutFoods(chosen, check.result()!) }
}
