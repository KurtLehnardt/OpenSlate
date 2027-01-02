/**
 * Several dishes per meal on the Meals tab (meal planner depth P4, issue #308;
 * design docs/specs/meal-planner-depth.md 10.1, 10.2 and 10.5).
 *
 * What a grid cell and the meal sheet show for a slot: its dishes in order,
 * each with the recipe it opens and the diet problem of that recipe; how many
 * dish lines a cell has room for; the sentence VoiceOver reads; the labels of
 * the dish buttons; and the confirmations before something is removed. The
 * dish rules themselves (ids, limits, promotion of the second dish) live in
 * the meals repository and lib/meal-dishes.ts; nothing here writes.
 *
 * PURE: no React, no database, no clock.
 */
import type { RecipeRecord } from './db/rows'
import { dishDietProblems, dishesOf, linkedRecipe, type Dish } from './meal-dishes'
import { joinNames } from './member-assign'
import { mealForSentence } from './meal-members'

type RecipeForDiet = Pick<RecipeRecord, 'id' | 'title' | 'ingredients' | 'tags'>

/** One dish as the grid and the meal sheet show it. */
export interface DishView {
  id: string
  title: string
  /** The recipe the dish opens, or null: no link, or an id that names no recipe (5.6). */
  recipeId: string | null
  /** Why the dish's recipe breaks the household's dietary restrictions, or null. */
  problem: string | null
  /** The dish comes from a repeating meal (meal_series, P6): the cell draws the repeat glyph. */
  repeat?: boolean
}

/**
 * The dishes of a meals row in order, each with its linked recipe (only one
 * that exists) and its diet problem (recipeDietProblem over every linked
 * dish, not only the first; 10.1).
 */
export function dishViews(
  meal: Parameters<typeof dishesOf>[0],
  recipesById: ReadonlyMap<string, RecipeForDiet>,
  householdSettings: unknown
): DishView[] {
  const dishes: Dish[] = dishesOf(meal)
  const problems = dishDietProblems(dishes, recipesById, householdSettings)
  return dishes.map((d) => ({
    id: d.id,
    title: d.title,
    recipeId: linkedRecipe(d, recipesById)?.id ?? null,
    problem: problems.get(d.id) ?? null,
  }))
}

/** A cell lists up to this many dishes on a regular-width screen, then "+N more" (10.1). */
export const ROOMY_CELL_LINES = 3

/** What a filled cell draws: the dish lines, and the count of dishes it leaves out. */
export interface CellLines {
  lines: string[]
  /** Dishes not drawn. */
  more: number
  /** "+2 more" (regular width) or "+2" (compact), or null when every dish is drawn. */
  moreText: string | null
}

/**
 * Regular width: up to three dish lines, then "+N more". Compact: the first
 * dish (the cell gives it up to two lines) and a "+N" badge (10.1, 10.6).
 */
export function cellLines(titles: readonly string[], roomy: boolean): CellLines {
  const room = roomy ? ROOMY_CELL_LINES : 1
  const lines = titles.slice(0, room)
  const more = Math.max(0, titles.length - lines.length)
  return { lines, more, moreText: more === 0 ? null : roomy ? `+${more} more` : `+${more}` }
}

/** The longest word a phone's cell shrinks to one line. */
const LONGEST_SHRUNK_WORD = 14

/**
 * Where a line may break with no space: after a hyphen or a slash, and between the characters of Thai, Chinese,
 * Japanese and Korean (their blocks, the full-width forms and the rare ideographs outside the basic plane).
 */
const BREAKS_WITHOUT_SPACES = /[-/\u0E00-\u0E7F\u1100-\u11FF\u2E80-\u9FFF\uAC00-\uD7AF\uD840-\uD87F\uF900-\uFAFF\uFF00-\uFFEF]/

/**
 * Whether a phone's cell keeps `title` on one line and makes it smaller. iOS shrinks it as far as it takes: React
 * Native 0.81 (Fabric) reads no `minimumFontScale`, so the only limit is 4pt. Only one short word gets this, which
 * would otherwise be broken in the middle; every other name wraps over two lines at its usual size.
 */
export function shrinksToOneLine(title: string): boolean {
  const word = title.trim()
  return !/\s/.test(word) && [...word].length <= LONGEST_SHRUNK_WORD && !BREAKS_WITHOUT_SPACES.test(word)
}

/** The line VoiceOver reads for a flagged dish: "Warning: satay sauce: contains peanut." */
export const dishWarningSentence = (dish: Pick<DishView, 'title' | 'problem'>): string =>
  dish.problem ? `Warning: ${dish.title}: ${dish.problem}.` : ''

/**
 * A filled cell as one sentence (10.5): "Dinner, Tuesday 23 December: Tacos,
 * rice and beans." then "For Ann and Bo." when the meal is for some members
 * (`memberNames`, the meal's active members; none means the whole family and
 * says nothing), then one sentence per repeating meal on the day
 * (`repeats`, lib/meal-repeat.ts repeatSentence: "Taco night repeats every
 * week on Tue."), then one warning per flagged dish.
 */
export function cellSentence(
  categoryName: string,
  dayLabel: string,
  dishes: readonly Pick<DishView, 'title' | 'problem'>[],
  memberNames: readonly string[] = [],
  repeats: readonly string[] = []
): string {
  const head = `${categoryName}, ${dayLabel}: ${joinNames(dishes.map((d) => d.title))}.`
  const warnings = dishes.filter((d) => d.problem).map(dishWarningSentence)
  return [head, mealForSentence(memberNames), ...repeats, ...warnings].filter((s) => s !== '').join(' ')
}

/** An empty cell: "Add Dinner for Tuesday 23 December". */
export const emptyCellLabel = (categoryName: string, dayLabel: string): string => `Add ${categoryName} for ${dayLabel}`

/** The meal sheet's heading: "Dinner · Tuesday 23 December". */
export const mealSheetTitle = (categoryName: string, dayLabel: string): string => `${categoryName} · ${dayLabel}`

/** What each dish button says to VoiceOver (10.5). */
export function dishActionLabels(title: string): { open: string; rename: string; up: string; down: string; remove: string } {
  return {
    open: `Open the recipe for ${title}`,
    rename: `Rename ${title}`,
    up: `Move ${title} up`,
    down: `Move ${title} down`,
    remove: `Remove ${title}`,
  }
}

/**
 * The dish ids after moving `dishId` one place up (-1) or down (+1), for
 * meals.reorderDishes; null when it cannot move (already first or last, or
 * not in the list).
 */
export function movedDishIds(ids: readonly string[], dishId: string, delta: -1 | 1): string[] | null {
  const i = ids.indexOf(dishId)
  const j = i + delta
  if (i < 0 || j < 0 || j >= ids.length) return null
  const out = [...ids]
  ;[out[i], out[j]] = [out[j], out[i]]
  return out
}

/** A confirmation before a removal: the alert's title, message and destructive button. */
export interface RemovalPrompt {
  title: string
  message: string
  confirm: string
}

/**
 * Removing a dish asks first only when it is the meal's last dish, because
 * that removes the whole meal (5.6). Any other dish goes at once.
 */
export function removeDishPrompt(dishCount: number, dishTitle: string, categoryName: string, dayLabel: string): RemovalPrompt | null {
  if (dishCount > 1) return null
  return {
    title: 'Remove this meal?',
    message: `${dishTitle} is the only dish, so removing it removes ${categoryName} on ${dayLabel}, with its calendar event if it has one.`,
    confirm: 'Remove meal',
  }
}

/** "Remove meal" always asks first (10.2). */
export function removeMealPrompt(dishCount: number, categoryName: string, dayLabel: string): RemovalPrompt {
  const dishes = dishCount === 1 ? 'its dish' : `all ${dishCount} dishes`
  return {
    title: 'Remove this meal?',
    message: `${categoryName} on ${dayLabel} and ${dishes} will be removed, with its calendar event if it has one.`,
    confirm: 'Remove meal',
  }
}
