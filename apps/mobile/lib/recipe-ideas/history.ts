/**
 * The meal history (docs/specs/recipe-ideas.md 3.2): when each recipe was last
 * made, how often, and when it is planned in the coming days. A planned meal
 * counts as made. Plan my week reads it, so the no-repeat window does not stop at
 * the edge of the week on screen.
 *
 * A few reads, whatever the number of meals: meals.listRange, a season at a time, and the repeating
 * meals (mealSeries.listRange, expanded by repeatDays below). The recipes are the ones the
 * caller already has. Days are `YYYY-MM-DD` keys of the household's calendar; the
 * device's time zone plays no part.
 */
import { dayNumber, dayToDate } from '@skylite/shared'
import type { Repos } from '../db/repos/types'
import type { MealRecord, MealSeriesRecord, RecipeRecord } from '../db/rows'
import { dishesOf } from '../meal-dishes'
import { effectiveEnd, lineageRoot, mealRuleProblem, parseMealRule } from '../meal-series'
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

/** Days read at once: the rows of a whole year hold up the screen of an old iPad for longer than a frame. */
const PAGE_DAYS = 92

/** The same rows as before, by what a change of one alters, so that a history that was read again and says the same stays the same object. */
export function sameHistoryRows(a: MealHistoryRows, b: MealHistoryRows): boolean {
  const same = <R extends MealRecord | MealSeriesRecord>(x: readonly R[], y: readonly R[]) =>
    x.length === y.length && x.every((r, i) => r.id === y[i].id && r.updated_at === y[i].updated_at && r.title === y[i].title && r.recipe_id === y[i].recipe_id)
  return same(a.meals, b.meals) && same(a.series, b.series)
}

export async function readHistoryRows(
  repos: Pick<Repos, 'meals' | 'mealSeries'>,
  householdId: string,
  today: string,
  through?: string
): Promise<MealHistoryRows> {
  const { from, to } = historyRange(today, through)
  const series = await repos.mealSeries.listRange(householdId, from, to)
  const meals: MealRecord[] = []
  for (let start = from; start <= to; start = addDaysToKey(start, PAGE_DAYS)) {
    const end = addDaysToKey(start, PAGE_DAYS - 1)
    meals.push(...(await repos.meals.listRange(householdId, start, end < to ? end : to)))
  }
  return { meals, series }
}

/** A typed meal is matched to a recipe by its title, ignoring case and spaces. */
const titleKey = (title: string) => title.toLowerCase().replace(/\s+/g, '')

const WEEKDAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
const weekday = (day: number) => (((day + 4) % 7) + 7) % 7 // 0 = Sunday; day 0 was a Thursday
const weekNumber = (day: number) => Math.floor((day + 4) / 7) // weeks start on Sunday, as the rules do

/**
 * The days in [from, to] each repeating meal shows on: what seriesDays of
 * lib/meal-series.ts gives, counted by day number. seriesDays expands through
 * rrule, about 30 µs a day in Hermes, which is too slow for a year of daily
 * repeats. A meal can only hold two kinds of rule (mealRepeatProblem): every
 * day, or every N weeks on chosen weekdays. history.test.ts holds the two
 * against each other.
 */
export function repeatDays(
  series: readonly MealSeriesRecord[],
  from: string,
  to: string
): { series: MealSeriesRecord; days: string[] }[] {
  const first = dayNumber(from)
  const last = dayNumber(to)
  if (first === null || last === null) return []
  const keys: string[] = []
  for (let day = first; day <= last; day++) keys.push(dayToDate(day))

  const lineages = new Map<string, MealSeriesRecord[]>()
  for (const s of series) {
    const lineage = lineages.get(lineageRoot(s))
    if (lineage) lineage.push(s)
    else lineages.set(lineageRoot(s), [s])
  }

  const out: { series: MealSeriesRecord; days: string[] }[] = []
  for (const lineage of lineages.values()) {
    for (const s of lineage) {
      const anchor = dayNumber(s.start_date)
      const rule = mealRuleProblem(s.recurrence, s.start_date) === null ? parseMealRule(s.recurrence) : null
      if (anchor === null || rule === null) continue
      const cut = effectiveEnd(s, lineage)
      const end = cut === null ? last : dayNumber(cut)
      if (end === null) continue
      const onDays = rule.freq === 'WEEKLY' ? new Set(rule.byDay.map((code) => WEEKDAY_CODES.indexOf(code))) : null
      const skipped = new Set(s.skip_dates)
      const days: string[] = []
      for (let day = Math.max(first, anchor); day <= Math.min(last, end); day++) {
        if (onDays && (!onDays.has(weekday(day)) || (weekNumber(day) - weekNumber(anchor)) % rule.interval !== 0)) continue
        const key = keys[day - first]
        if (!skipped.has(key)) days.push(key)
      }
      out.push({ series: s, days })
    }
  }
  return out
}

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
export function buildMealHistory(input: MealHistoryInput): MealHistory {
  const steps = mealHistorySteps(input)
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
  }
}

/** Rows between two looks at the clock. */
const ROWS_A_STEP = 32

/** `buildMealHistory` in steps: a caller that must not hold up the screen may stop at each. */
export function* mealHistorySteps({ today, through, meals, series, recipes }: MealHistoryInput): Generator<undefined, MealHistory> {
  const { from, to } = historyRange(today, through)
  const ids = new Set<string>()
  const byTitle = new Map<string, string | null>() // null: more than one recipe has the title
  let row = 0
  for (const r of recipes) {
    if (++row % ROWS_A_STEP === 0) yield
    ids.add(r.id)
    const key = titleKey(r.title)
    if (key !== '') byTitle.set(key, byTitle.has(key) ? null : r.id)
  }

  const uses = new Map<string, Map<string, string>>() // recipe id -> `day|slot` -> day
  const recipesOf = (row: MealRecord | MealSeriesRecord): string[] => {
    const found: string[] = []
    for (const dish of dishesOf(row)) {
      const id = dish.recipe_id ? (ids.has(dish.recipe_id) ? dish.recipe_id : null) : byTitle.get(titleKey(dish.title))
      if (id) found.push(id)
    }
    return found
  }
  const add = (recipeIds: readonly string[], slot: string, date: string) => {
    for (const id of recipeIds) {
      let days = uses.get(id)
      if (!days) uses.set(id, (days = new Map()))
      days.set(`${date}|${slot}`, date)
    }
  }
  for (const meal of meals) {
    if (++row % ROWS_A_STEP === 0) yield
    if (meal.date >= from && meal.date <= to) add(recipesOf(meal), meal.meal_type, meal.date)
  }
  yield
  for (const { series: repeat, days } of repeatDays(series, from, to)) {
    yield
    const recipeIds = recipesOf(repeat) // once per series, not once per day
    for (const date of days) add(recipeIds, repeat.meal_type, date)
  }

  const countFrom = addDaysToKey(today, -COUNT_DAYS)
  const out = new Map<string, RecipeHistory>()
  for (const [id, days] of uses) {
    if (++row % ROWS_A_STEP === 0) yield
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
