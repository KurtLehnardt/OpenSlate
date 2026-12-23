/**
 * One change to a repeating meal from the meal sheet (meal planner depth P6,
 * issue #310; docs/specs/meal-planner-depth.md 5.3, 10.2, 10.3), run through
 * the meal_series repository (P2), which owns every lineage rule. Nothing here
 * decides which member covers a day or where a member ends.
 *
 * - makeRepeat: meal_series.makeRepeat. When the meal already repeats (another
 *   device made it repeat, or the sheet was a moment out of date), the series
 *   it returns is changed in place with update, never a second series; an end
 *   date chosen in the editor is set the same way (makeRepeat has no end).
 *   Callers run the whole action in one repos.tx (useMealSeriesAction), so
 *   the repeat and its end commit together.
 * - update: the whole series in place, for a meal's own repeat edited from
 *   the meal's sheet (#322 review, N1: never editFrom on the meal's own day,
 *   which the series skips).
 * - editFrom / editDay / skipDay / stopFrom: "This and future days", "This day
 *   only", "Skip this day" and "Stop repeating" on day D of an occurrence.
 */
import type { MealRecord, MealSeriesRecord } from './db/rows'
import type { MealSeriesChange, MealSeriesRepo } from './db/repos/types'
import type { DishInput } from './meal-dishes'
import { withStartWeekday } from './meal-series'

export type MealSeriesAction =
  | { kind: 'makeRepeat'; mealId: string; rule: string; endDate: string | null }
  | { kind: 'update'; seriesId: string; change: MealSeriesChange }
  | { kind: 'editFrom'; seriesId: string; day: string; change: MealSeriesChange }
  | { kind: 'editDay'; seriesId: string; day: string; dishes: readonly DishInput[] }
  | { kind: 'skipDay'; seriesId: string; day: string }
  | { kind: 'stopFrom'; seriesId: string; day: string }

type SeriesRepo = Pick<MealSeriesRepo, 'makeRepeat' | 'update' | 'editFrom' | 'editDay' | 'skipDay' | 'stopFrom'>

/** Runs the action. Resolves the series or meal written (null when nothing is left to show). Throws a message fit to show. */
export async function runSeriesAction(repo: SeriesRepo, action: MealSeriesAction): Promise<MealSeriesRecord | MealRecord | null> {
  switch (action.kind) {
    case 'makeRepeat': {
      const { created, series } = await repo.makeRepeat(action.mealId, action.rule)
      if (!series) throw new Error('This meal is no longer planned.')
      const change: MealSeriesChange = {}
      // An existing repeat takes the rule the family chose, with its own start weekday kept.
      // Only reached in a race (the sheet offers Make only when the meal does not repeat). Accepted as last write
      // wins (spec 7.6): when the member to edit is a split that starts on another weekday, withStartWeekday adds
      // that weekday, which the family did not pick; and endDate null clears an end another device set.
      if (!created) change.recurrence = withStartWeekday(action.rule, series.start_date)
      if (action.endDate !== null || !created) change.end_date = action.endDate
      if (Object.keys(change).length === 0) return series
      const updated = await repo.update(series.id, change)
      if (!updated) throw new Error('This repeat no longer exists.')
      return updated
    }
    case 'update': {
      const updated = await repo.update(action.seriesId, action.change)
      if (!updated) throw new Error('This repeat no longer exists.')
      return updated
    }
    case 'editFrom':
      return repo.editFrom(action.seriesId, action.day, action.change)
    case 'editDay':
      return repo.editDay(action.seriesId, action.day, action.dishes)
    case 'skipDay':
      await repo.skipDay(action.seriesId, action.day)
      return null
    case 'stopFrom':
      await repo.stopFrom(action.seriesId, action.day)
      return null
  }
}
