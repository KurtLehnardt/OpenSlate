/**
 * "Suggested for tonight" (docs/specs/recipe-ideas.md 4 and 5.1): from the rows of the app to the ideas of
 * `suggestMeals`. Pure: no React, no database, no clock. hooks/useSuggestions.ts reads the rows and runs `ideaSteps`
 * in small pieces (pieces.ts).
 *
 * A calculation keeps the settings it started with, and a result keeps the ones it was made with. So two things guard
 * the family's allergies: `sameSources` says when a result must be made again, and `suitableIdeas` leaves out, at every
 * drawing, each idea whose recipe, food settings or day is no longer the one it was made for. The last check is made
 * where the dinner is written (plan-idea.ts).
 */
import {
  dayToDate,
  dayNumber,
  isDietaryRestriction,
  isSectionHeader,
  normalizeIngredientName,
  normalizeTag,
  parseIngredientLine,
  startSuggestMeals,
  suggestionDay,
  TOMORROW_MINUTE,
  TOO_LATE_MINUTE,
  type SuggestCache,
  type SuggestInput,
  type SuggestResult,
  type Suggestion,
  type VersionedRecipe,
} from '@skylite/shared'
import type { MealRecord, MealSeriesRecord, PantryItemRecord, RecipeRecord } from '../db/rows'
import { toPlannerRecipe } from '../meal-plan/apply'
import { categoriesFromOverrides, categoryName, isHidden } from '../meal-plan/categories'
import { resolveMealPlanSettings } from '../meal-plan/settings'
import { getMealPreferences } from '../meal-prefs'
import { slotKeyOf } from '../meal-repeat'
import { mealHistorySteps, UPCOMING_DAYS, type MealHistoryRows } from './history'
import { ideaStock } from './stock'

/** The meal the suggestions are for. */
export const IDEA_SLOT = 'dinner'

// --- the food settings ----------------------------------------------------------------------------------------------

export interface FoodSettings {
  constraints: SuggestInput['constraints'] & { noRepeatDays: number }
  cuisines: string[]
  staples: string[]
  /** The household's name for dinner. */
  dinnerName: string
  /** The dinner category is hidden: nothing is suggested. */
  hidden: boolean
  /** What decides which recipes the family may eat, as text. Two settings with the same text leave out the same recipes. */
  rulesKey: string
}

/**
 * The diets as they are stored, for the engine. `getMealPreferences` drops a diet it does not know; here it stays in,
 * because the engine then says that nothing is enforced for it, and a person has to hear that.
 */
function dietsToEnforce(settings: unknown): readonly string[] {
  const known = getMealPreferences(settings).dietaryRestrictions
  const object = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
  const root = object(settings)
  const raw = object(root.meal_preferences).dietary_restrictions ?? root.meal_dietary_restrictions
  if (raw === undefined || raw === null) return known
  const list = typeof raw === 'string' ? [raw] : raw
  // Not a list at all: handed on as it is, so that the engine warns.
  if (!Array.isArray(list)) return known.length > 0 ? known : (raw as never)
  return [...known, ...list.filter((r) => !isDietaryRestriction(normalizeTag(r))).map(String)]
}

export function foodSettings(settings: unknown): FoodSettings {
  const plan = resolveMealPlanSettings(settings)
  const constraints = {
    includeTags: plan.diet,
    excludeTags: plan.excludeTags,
    excludeIngredients: plan.excludeIngredients,
    dietaryRestrictions: dietsToEnforce(settings) as string[],
    noRepeatDays: plan.noRepeatDays,
  }
  const categories = categoriesFromOverrides(plan.categories)
  const { noRepeatDays: _window, ...rules } = constraints
  return {
    constraints,
    cuisines: getMealPreferences(settings).cuisines,
    staples: plan.staples,
    dinnerName: categoryName(categories, IDEA_SLOT),
    hidden: isHidden(categories, IDEA_SLOT),
    rulesKey: JSON.stringify(rules),
  }
}

// --- the time -------------------------------------------------------------------------------------------------------

/** The minutes of the day at which the suggestions change: before 14:00, from 14:00 and from 20:00. */
export const DAY_PARTS = [0, TOO_LATE_MINUTE, TOMORROW_MINUTE] as const

export interface IdeaTime {
  /** The household's date. */
  today: string
  /** The start of the running part of the day, one of DAY_PARTS. The minute itself does not matter to the ideas. */
  minute: number
}

/** From a wall clock text, 'YYYY-MM-DDTHH:mm:ss'. */
export function ideaTime(wallClock: string): IdeaTime {
  const minute = Number(wallClock.slice(11, 13)) * 60 + Number(wallClock.slice(14, 16))
  return { today: wallClock.slice(0, 10), minute: [...DAY_PARTS].reverse().find((m) => m <= minute) ?? 0 }
}

/** The wall clock at which the part of the day after `time` starts. */
export function nextIdeaTime({ today, minute }: IdeaTime): string {
  const next = DAY_PARTS.find((m) => m > minute)
  if (next === undefined) return `${dayAfter(today)}T00:00:00`
  return `${today}T${String(Math.floor(next / 60)).padStart(2, '0')}:${String(next % 60).padStart(2, '0')}:00`
}

export const dayAfter = (day: string): string => dayToDate(dayNumber(day)! + 1)

export interface IdeaDay {
  date: string
  when: 'today' | 'tomorrow'
}

export interface Dinners {
  meals: readonly Pick<MealRecord, 'date' | 'meal_type'>[]
  repeats: ReadonlyMap<string, readonly MealSeriesRecord[]>
}

/** Whether the day has a dinner, written or repeating. */
export const hasDinner = ({ meals, repeats }: Dinners, date: string): boolean =>
  meals.some((m) => m.meal_type === IDEA_SLOT && m.date === date) || (repeats.get(slotKeyOf(date, IDEA_SLOT))?.length ?? 0) > 0

/** The dinner that is missing: today until 20:00, else tomorrow. Null when both are planned or dinner is hidden. */
export function ideaDay({ today, minute }: IdeaTime, hidden: boolean, dinners: Dinners): IdeaDay | null {
  const planned = [today, dayAfter(today)].filter((day) => hasDinner(dinners, day))
  return suggestionDay({ today, minuteOfDay: minute, planned, hidden })
}

/** The last day of the meal history: planned meals are looked for as far after the meal as the engine does. */
export function historyThrough(date: string, noRepeatDays: number): string {
  return dayToDate(dayNumber(date)! + Math.max(UPCOMING_DAYS, noRepeatDays - 1))
}

// --- the calculation ------------------------------------------------------------------------------------------------

/** What the ideas need of a recipe. */
export type IdeaRecipe = Pick<RecipeRecord, 'id' | 'title' | 'ingredients' | 'tags' | 'image_url' | 'updated_at'>

export interface IdeaSources extends IdeaTime {
  date: string
  recipes: readonly IdeaRecipe[]
  pantry: readonly PantryItemRecord[]
  history: MealHistoryRows
  food: FoodSettings
  /** "Never suggest" (kv ideas.never). */
  never: readonly string[]
  /** "Not tonight" (kv ideas.dismissed), as far as it holds today. */
  dismissed: readonly string[]
}

/** Nothing changed, so the result is the one that is there. The rows are compared by identity: a query that was read again and says the same keeps its rows. */
export function sameSources(a: IdeaSources, b: IdeaSources): boolean {
  return (Object.keys(b) as (keyof IdeaSources)[]).every((key) => a[key] === b[key])
}

/** The planner's reading of a recipe, with the version its results are kept under. */
export const ideaRecipe = (r: IdeaRecipe): VersionedRecipe => ({ ...toPlannerRecipe(r), updatedAt: r.updated_at })

/** Recipes read between two looks at the clock. */
const RECIPES_A_STEP = 4

/** The ideas for `sources`, in steps: a caller may stop at each. An error of the engine is in the result; one before it is thrown. */
export function* ideaSteps(sources: IdeaSources, cache: SuggestCache): Generator<undefined, SuggestResult> {
  const { today, minute, date, food } = sources
  const history = yield* mealHistorySteps({ ...sources.history, today, through: historyThrough(date, food.constraints.noRepeatDays), recipes: sources.recipes })
  const recipes: VersionedRecipe[] = []
  for (const recipe of sources.recipes) {
    recipes.push(ideaRecipe(recipe))
    if (recipes.length % RECIPES_A_STEP === 0) yield
  }
  const job = startSuggestMeals(
    {
      recipes,
      ...ideaStock(sources.pantry, food.staples),
      today,
      minuteOfDay: minute,
      date,
      slot: IDEA_SLOT,
      history,
      constraints: { ...food.constraints, excludeRecipeIds: sources.never },
      preferredCuisines: food.cuisines,
      dismissedRecipeIds: sources.dismissed,
    },
    cache
  )
  while (job.step()) yield
  return job.result()!
}

// --- what may be shown ----------------------------------------------------------------------------------------------

export interface IdeaResult {
  sources: IdeaSources
  result: SuggestResult
}

export interface Idea extends Suggestion {
  /** The recipe as it is now. */
  recipe: IdeaRecipe
  /** False when the food rules had no ingredients to look at, or not all of them. */
  ingredientsKnown: boolean
}

/** At least one ingredient can be read, and none is stored in a form that never reaches the food rules (toPlannerRecipe). */
export function ingredientsKnown(recipe: IdeaRecipe): boolean {
  const stored: unknown = recipe.ingredients
  if (!Array.isArray(stored) || !stored.every((e) => typeof e === 'string' || typeof (e as { item?: unknown } | null)?.item === 'string')) return false
  const lines = toPlannerRecipe(recipe).ingredients as string[]
  return lines.some((line) => !isSectionHeader(line) && normalizeIngredientName(parseIngredientLine(line).item) !== '')
}

const foodText = (r: IdeaRecipe) => JSON.stringify([r.title, r.ingredients, r.tags])

/**
 * The ideas of a result that still hold. While a new calculation runs the old ideas stay on the screen, so each is held
 * against what is true now: another day, other food settings, a recipe that was changed or deleted, or one that somebody
 * put aside, and it is gone at once.
 */
export function suitableIdeas(made: IdeaResult | null, now: Pick<IdeaSources, 'date' | 'recipes' | 'food' | 'never' | 'dismissed'>): Idea[] {
  if (!made || made.sources.date !== now.date || made.sources.food.rulesKey !== now.food.rulesKey) return []
  return made.result.ideas.flatMap((idea) => {
    if (now.never.includes(idea.recipeId) || now.dismissed.includes(idea.recipeId)) return []
    const recipe = now.recipes.find((r) => r.id === idea.recipeId)
    if (!recipe) return []
    const before = made.sources.recipes === now.recipes ? recipe : made.sources.recipes.find((r) => r.id === idea.recipeId)
    return before === recipe || (before && foodText(before) === foodText(recipe)) ? [{ ...idea, recipe, ingredientsKnown: ingredientsKnown(recipe) }] : []
  })
}
