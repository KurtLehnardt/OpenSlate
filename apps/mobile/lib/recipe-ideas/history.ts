/**
 * The meal history (docs/specs/recipe-ideas.md 3.2): when each recipe was last
 * made, how often, and when it is planned in the coming days. A planned meal
 * counts as made. Plan my week reads it, so the no-repeat window does not stop at
 * the edge of the week on screen.
 *
 * Two reads, whatever the number of meals: meals.listRange and the repeating
 * meals (mealSeries.listRange, expanded here). The recipes are the ones the
 * caller already has. Days are `YYYY-MM-DD` keys of the household's calendar; the
 * device's time zone plays no part.
 */
import type { Repos } from '../db/repos/types'
import type { MealRecord, MealSeriesRecord, RecipeRecord } from '../db/rows'
import { dishesOf } from '../meal-dishes'
import { seriesOccurrences } from '../meal-series'
import { addDaysToKey } from '../meal-week'

/** Days before today that are read. */
export const HISTORY_DAYS = 366
/** Days before today in which the uses are counted. */
export const COUNT_DAYS = 180
/** Days from today, today included, whose planned meals are reported. */
export const UPCOMING_DAYS = 7

export interface RecipeHistory {
  /** The last day before today, or null. */
  lastDate: string | null
  /** Meals with the recipe in the last COUNT_DAYS days before today. */
  count: number
  /** Days from today on with the recipe, in order. */
  upcoming: readonly string[]
}

/** By recipe id. A recipe that was never planned has no entry. */
export type MealHistory = ReadonlyMap<string, RecipeHistory>

export interface MealHistoryRows {
  meals: readonly MealRecord[]
  series: readonly MealSeriesRecord[]
}

/**
 * The days that are read. `through` moves the last day further out than the
 * coming week, for a plan of a week that starts later.
 */
export function historyRange(today: string, through?: string): { from: string; to: string } {
  const week = addDaysToKey(today, UPCOMING_DAYS - 1)
  return { from: addDaysToKey(today, -HISTORY_DAYS), to: through && through > week ? through : week }
}

export async function readHistoryRows(
  repos: Pick<Repos, 'meals' | 'mealSeries'>,
  householdId: string,
  today: string,
  through?: string
): Promise<MealHistoryRows> {
  const { from, to } = historyRange(today, through)
  const [meals, series] = await Promise.all([
    repos.meals.listRange(householdId, from, to),
    repos.mealSeries.listRange(householdId, from, to),
  ])
  return { meals, series }
}

/** A typed meal is matched to a recipe by its title, ignoring case and spaces. */
const titleKey = (title: string) => title.toLowerCase().replace(/\s+/g, '')

export interface MealHistoryInput extends MealHistoryRows {
  today: string
  through?: string
  recipes: readonly Pick<RecipeRecord, 'id' | 'title'>[]
}

/**
 * Every dish of every meal and repeating meal in the range. A linked dish counts
 * for its recipe (a link to a recipe that is gone counts for nothing); a typed
 * dish counts when exactly one recipe has its title. A recipe counts once per
 * meal (day and slot), however many of its dishes name it.
 */
export function buildMealHistory({ today, through, meals, series, recipes }: MealHistoryInput): MealHistory {
  const { from, to } = historyRange(today, through)
  const ids = new Set<string>()
  const byTitle = new Map<string, string | null>() // null: more than one recipe has the title
  for (const r of recipes) {
    ids.add(r.id)
    const key = titleKey(r.title)
    if (key !== '') byTitle.set(key, byTitle.has(key) ? null : r.id)
  }

  const uses = new Map<string, Map<string, string>>() // recipe id -> `day|slot` -> day
  const add = (row: MealRecord | MealSeriesRecord, date: string) => {
    for (const dish of dishesOf(row)) {
      const id = dish.recipe_id ? (ids.has(dish.recipe_id) ? dish.recipe_id : null) : byTitle.get(titleKey(dish.title))
      if (!id) continue
      let days = uses.get(id)
      if (!days) uses.set(id, (days = new Map()))
      days.set(`${date}|${row.meal_type}`, date)
    }
  }
  for (const meal of meals) if (meal.date >= from && meal.date <= to) add(meal, meal.date)
  for (const o of seriesOccurrences(series, from, to)) add(o.series, o.date)

  const countFrom = addDaysToKey(today, -COUNT_DAYS)
  const out = new Map<string, RecipeHistory>()
  for (const [id, days] of uses) {
    let lastDate: string | null = null
    let count = 0
    const upcoming = new Set<string>()
    for (const date of days.values()) {
      if (date >= today) {
        upcoming.add(date)
        continue
      }
      if (lastDate === null || date > lastDate) lastDate = date
      if (date >= countFrom) count++
    }
    out.set(id, { lastDate, count, upcoming: [...upcoming].sort() })
  }
  return out
}
