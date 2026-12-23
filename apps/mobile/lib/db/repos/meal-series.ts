/**
 * Repeating meals repository (meal planner depth P2, issue #306; design
 * docs/specs/meal-planner-depth.md 5.3, 5.6, 7.6, 8).
 *
 * The rules live in the pure lib/meal-series.ts; this file reads the rows a
 * change needs, asks those functions what to write, and writes it in one
 * transaction. Every row written passes the row validator first
 * (assertValidMealRow). Series rows are upserted with
 * INSERT ... ON CONFLICT (id) DO UPDATE, so a derived id that already exists
 * (an emptied member, or one that arrived by sync) is rewritten, never a
 * primary-key failure.
 *
 * Changes to a repeat on day D act on X, the lineage member covering D (found
 * from any member's id), and R, its root.
 */
import type { Driver } from '../driver'
import { emit } from '../bus'
import { decodeRow, decodeRows, encodeRow, parseJson, TABLES, type MealRecord, type MealSeriesRecord } from '../rows'
import { generateId } from '../../utils'
import { isDateKey } from '../../pantry-key'
import { WEEKDAY_NAMES, weekdayOf } from '../../event-repeat'
import { categoriesOf, categoryName, DEFAULT_CATEGORY_NAMES, isHidden } from '../../meal-plan/categories'
import { resolveMealPlanSettings } from '../../meal-plan/settings'
import {
  MAX_DISHES,
  dishColumns,
  dishesOf,
  normaliseMealMembers,
  withUniqueIds,
} from '../../meal-dishes'
import {
  coveringMember,
  isEmptied,
  isRuleDay,
  isShownDay,
  lineageOf,
  lineageRoot,
  makeRepeatPlan,
  mealRuleProblem,
  normaliseSkipDates,
  repeatSeriesId,
  seriesOccurrences,
  skipWrites,
  splitRow,
  splitSeriesId,
  stopWrites,
  type SeriesEdit,
  type SeriesWrite,
} from '../../meal-series'
import {
  assertValidMealRow,
  categoryFallback,
  emitMealWrite,
  insertMeal,
  preparedDishes,
  readMealAt,
  saveMeal,
  type MealWriteResult,
} from './meals'
import { createEventsRepo } from './events'
import type { MealSeriesChange, MealSeriesRepo } from './types'

const SERIES_COLUMNS = TABLES.meal_series.columns.filter((c) => c !== 'updated_at')
/** Every column a rewrite of an existing id sets: all but the id and created_at (the trigger moves updated_at). */
const UPSERT_SET = SERIES_COLUMNS.filter((c) => c !== 'id' && c !== 'created_at')

async function readSeries(d: Driver, id: string): Promise<MealSeriesRecord | null> {
  const row = await d.get<Record<string, unknown>>('SELECT * FROM meal_series WHERE id = ?', [id])
  return row ? decodeRow('meal_series', row) : null
}

/** Every live member of the lineage of root `rootId` (the root itself, if live, and every series split from it). */
async function readLineage(d: Driver, rootId: string): Promise<MealSeriesRecord[]> {
  const rows = await d.all<Record<string, unknown>>('SELECT * FROM meal_series WHERE id = ? OR split_from = ?', [rootId, rootId])
  return lineageOf(decodeRows('meal_series', rows), rootId)
}

/**
 * Insert or rewrite a whole series row (every column but id and created_at),
 * after the validator has seen it. For derived ids and rows already read
 * (splits, stops, skips, make-repeat, update in place); a new series uses insertSeries.
 */
type NewSeriesRow = Omit<MealSeriesRecord, 'created_at' | 'updated_at'> & Partial<Pick<MealSeriesRecord, 'created_at' | 'updated_at'>>

async function upsertSeries(d: Driver, row: NewSeriesRow): Promise<boolean> {
  const clean: NewSeriesRow = { ...row, skip_dates: normaliseSkipDates(row.skip_dates, row.start_date, row.end_date) }
  assertValidMealRow('meal_series', clean)
  const enc = encodeRow('meal_series', clean)
  const names = SERIES_COLUMNS.filter((c) => enc[c] !== undefined)
  const res = await d.run(
    `INSERT INTO meal_series (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})
     ON CONFLICT (id) DO UPDATE SET ${UPSERT_SET.map((c) => `${c} = excluded.${c}`).join(', ')}`,
    names.map((n) => enc[n])
  )
  return res.changes > 0
}

/** Insert a new series (a generated id): a plain INSERT, so an id that is taken fails instead of overwriting a row. */
async function insertSeries(d: Driver, row: NewSeriesRow): Promise<void> {
  const clean: NewSeriesRow = { ...row, skip_dates: normaliseSkipDates(row.skip_dates, row.start_date, row.end_date) }
  assertValidMealRow('meal_series', clean)
  const enc = encodeRow('meal_series', clean)
  const names = SERIES_COLUMNS.filter((c) => enc[c] !== undefined)
  await d.run(`INSERT INTO meal_series (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, names.map((n) => enc[n]))
}

async function applyWrites(d: Driver, writes: readonly SeriesWrite[]): Promise<boolean> {
  let changed = false
  for (const w of writes) {
    if (w.kind === 'delete') changed = (await d.run('DELETE FROM meal_series WHERE id = ?', [w.id])).changes > 0 || changed
    else changed = (await upsertSeries(d, w.row)) || changed
  }
  return changed
}

/** X, the member covering `day` in the lineage of series `seriesId`, with the whole lineage. Throws when there is none. */
async function covering(d: Driver, seriesId: string, day: string): Promise<{ x: MealSeriesRecord; lineage: MealSeriesRecord[] }> {
  if (!isDateKey(day)) throw new Error(`A repeating meal change needs a day 'YYYY-MM-DD'; got ${day}`)
  const series = await readSeries(d, seriesId)
  if (!series) throw new Error('This repeat no longer exists.')
  const lineage = await readLineage(d, lineageRoot(series))
  const x = coveringMember(lineage, day)
  if (!x) throw new Error('This repeat has not started on that day.')
  return { x, lineage }
}

function assertRuleDay(x: MealSeriesRecord, lineage: readonly MealSeriesRecord[], day: string): void {
  if (!isRuleDay(x, lineage, day)) throw new Error('That day is not one of the days this meal repeats on.')
}

/**
 * A change that starts from `day` ("this and future days", "this day only")
 * needs a day the repeat shows on: not a skipped day, and so never the only
 * day of an emptied member, which a change would otherwise bring back.
 */
function assertShownDay(x: MealSeriesRecord, lineage: readonly MealSeriesRecord[], day: string): void {
  if (!isShownDay(x, lineage, day)) throw new Error('This meal does not repeat on that day any more.')
}

async function settingsOf(d: Driver, householdId: string): Promise<unknown> {
  const hh = await d.get<{ settings: string | null }>('SELECT settings FROM households WHERE id = ?', [householdId])
  return parseJson<unknown>(hh?.settings ?? null, null)
}

/** "Tuesday's dinner already has 7 dishes. Remove one first." (a renamed category keeps its capitals). */
export function dayFullMessage(day: string, mealType: string, settings: unknown, count: number): string {
  const name = categoryName(categoriesOf(settings), mealType)
  const shown = (Object.values(DEFAULT_CATEGORY_NAMES) as string[]).includes(name) ? name.toLowerCase() : name
  return `${WEEKDAY_NAMES[weekdayOf(day)].long}'s ${shown} already has ${count} ${count === 1 ? 'dish' : 'dishes'}. Remove one first.`
}

/** The edit of a "this and future days" change or an in-place update, as row columns for row `rowId`. */
async function editOf(d: Driver, x: MealSeriesRecord, rowId: string, change: MealSeriesChange): Promise<SeriesEdit> {
  const edit: SeriesEdit = {}
  if (change.dishes !== undefined) {
    const fallback = await categoryFallback(d, x.household_id, x.meal_type)
    Object.assign(edit, dishColumns(rowId, preparedDishes(change.dishes, dishesOf(x)), fallback))
  }
  if (change.member_ids !== undefined) edit.member_ids = normaliseMealMembers(change.member_ids)
  if (change.recurrence !== undefined) edit.recurrence = change.recurrence
  if (change.end_date !== undefined) {
    if (change.end_date !== null && !isDateKey(change.end_date)) throw new Error('A repeat ends on a day.')
    edit.end_date = change.end_date
  }
  return edit
}

export function createMealSeriesRepo(d: Driver): MealSeriesRepo {
  const get = (id: string) => readSeries(d, id)

  const listRange = async (householdId: string, _from: string, to: string): Promise<MealSeriesRecord[]> =>
    decodeRows(
      'meal_series',
      // Every series starting on or before `to`, ended or not: a member that
      // ended before the range can still end the member before it (5.3).
      await d.all<Record<string, unknown>>(
        'SELECT * FROM meal_series WHERE household_id = ? AND start_date <= ? ORDER BY start_date, id',
        [householdId, to]
      )
    )

  return {
    get,
    listRange,

    async occurrences(householdId, from, to) {
      return seriesOccurrences(await listRange(householdId, from, to), from, to)
    },

    lineage: (rootId) => readLineage(d, rootId),

    async create(input) {
      if (!isDateKey(input.start_date)) throw new Error('A repeat starts on a day.')
      const problem = mealRuleProblem(input.recurrence, input.start_date)
      if (problem) throw new Error(`This repeat ${problem}.`)
      const id = input.id ?? generateId()
      const dishes = preparedDishes(input.dishes, [])
      if (dishes.length === 0) throw new Error('A meal needs at least one dish.')
      // A new series' first dish has the series' own id (first_dish_id NULL).
      dishes[0] = { ...dishes[0], id }
      await d.tx(async (t) => {
        const fallback = await categoryFallback(t, input.household_id, input.meal_type)
        const row: NewSeriesRow = {
          id,
          household_id: input.household_id,
          meal_type: input.meal_type,
          ...dishColumns(id, dishes, fallback),
          member_ids: normaliseMealMembers(input.member_ids ?? []),
          recurrence: input.recurrence,
          start_date: input.start_date,
          end_date: input.end_date ?? null,
          skip_dates: [],
          split_from: null,
        }
        if (row.end_date !== null && (!isDateKey(row.end_date) || row.end_date < row.start_date)) {
          throw new Error('A repeat cannot end before it starts.')
        }
        await insertSeries(t, row)
      })
      emit('meal_series')
      return (await get(id))!
    },

    async update(id, change) {
      const changed = await d.tx(async (t) => {
        const x = await readSeries(t, id)
        if (!x) return null
        // An emptied member only ends the member before it (5.3); giving it
        // days again would bring a stopped menu back.
        if (isEmptied(x) && change.end_date !== undefined && change.end_date !== x.start_date) {
          throw new Error('This repeat was stopped. Make the meal repeat again instead.')
        }
        const row = { ...x, ...(await editOf(t, x, x.id, change)) }
        const problem = mealRuleProblem(row.recurrence, row.start_date)
        if (problem) throw new Error(`This repeat ${problem}.`)
        if (row.end_date !== null && row.end_date < row.start_date) throw new Error('A repeat cannot end before it starts.')
        return upsertSeries(t, row)
      })
      if (changed === null) return null
      if (changed) emit('meal_series')
      return get(id)
    },

    async skipDay(seriesId, day) {
      const changed = await d.tx(async (t) => {
        const { x, lineage } = await covering(t, seriesId, day)
        assertRuleDay(x, lineage, day)
        return applyWrites(t, skipWrites(lineage, x, day))
      })
      if (changed) emit('meal_series')
    },

    async editFrom(seriesId, day, change) {
      const id = await d.tx(async (t) => {
        const { x, lineage } = await covering(t, seriesId, day)
        assertShownDay(x, lineage, day)
        const rowId = day === x.start_date ? x.id : splitSeriesId(lineageRoot(x), day)
        const row = splitRow(x, day, await editOf(t, x, rowId, change))
        await upsertSeries(t, row)
        return row.id
      })
      emit('meal_series')
      return (await get(id))!
    },

    async stopFrom(seriesId, day) {
      const changed = await d.tx(async (t) => {
        if (!isDateKey(day)) throw new Error(`A repeating meal change needs a day 'YYYY-MM-DD'; got ${day}`)
        const series = await readSeries(t, seriesId)
        if (!series) throw new Error('This repeat no longer exists.')
        const lineage = await readLineage(t, lineageRoot(series))
        const x = coveringMember(lineage, day) ?? lineage[0]
        return applyWrites(t, stopWrites(lineage, x, day))
      })
      if (changed) emit('meal_series')
    },

    async editDay(seriesId, day, input) {
      let result: MealWriteResult = { meals: false, events: false, eventMembers: false }
      let seriesChanged = false
      const mealId = await d.tx(async (t) => {
        const { x, lineage } = await covering(t, seriesId, day)
        assertShownDay(x, lineage, day)
        const settings = await settingsOf(t, x.household_id)
        const meal = await readMealAt(t, x.household_id, day, x.meal_type)
        const dishes = preparedDishes(input, dishesOf(x))
        if (dishes.length === 0) throw new Error('A meal needs at least one dish.')
        // Refused before anything is written (5.3).
        const already = meal ? dishesOf(meal).length : 0
        if (meal && already + dishes.length > MAX_DISHES) throw new Error(dayFullMessage(day, x.meal_type, settings, already))

        seriesChanged = await applyWrites(t, skipWrites(lineage, x, day))
        const fallback = categoryName(categoriesOf(settings), x.meal_type)
        let id: string
        if (meal) {
          // Appended to the day's meal, which keeps its own members; a dish id
          // the meal already uses gets a new one.
          const current = dishesOf(meal)
          const appended = withUniqueIds(dishes, [meal.id, ...current.map((c) => c.id)], generateId)
          const after: MealRecord = { ...meal, ...dishColumns(meal.id, [...current, ...appended], fallback) }
          result = await saveMeal(t, meal, after, { retitle: true })
          id = meal.id
        } else {
          // A new meal with the series' members; its first dish keeps the
          // series' first dish id when it is that dish (COALESCE(X.first_dish_id, X.id)).
          id = generateId()
          await insertMeal(t, {
            id,
            household_id: x.household_id,
            date: day,
            meal_type: x.meal_type,
            ...dishColumns(id, dishes, fallback),
            member_ids: [...x.member_ids],
          })
          result.meals = true
        }
        // The day stays on the calendar only when it was there (spec 8):
        // "Add to calendar" on and the category shown.
        // A new event takes the meal's members itself (upsertForMeal), and emits event_members.
        if (resolveMealPlanSettings(settings).addToCalendar && !isHidden(categoriesOf(settings), x.meal_type)) {
          await createEventsRepo(t).upsertForMeal(id)
          result.events = true
        }
        return id
      })
      if (seriesChanged) emit('meal_series')
      emitMealWrite(result)
      const row = await d.get<Record<string, unknown>>('SELECT * FROM meals WHERE id = ?', [mealId])
      return decodeRow('meals', row!)
    },

    async makeRepeat(mealId, rule) {
      const outcome = await d.tx(async (t) => {
        const row = await t.get<Record<string, unknown>>('SELECT * FROM meals WHERE id = ?', [mealId])
        if (!row) throw new Error('This meal is no longer planned.')
        const meal = decodeRow('meals', row)
        const rows = await readLineage(t, repeatSeriesId(meal.id))
        // On a rewrite over an earlier lineage, the later days that have a meal in this slot for the repeat's members
        // (a meal for everyone, or one sharing a member with it) stay skipped, so none shows twice (#329 review, F1).
        // A first write reads none: it skips the meal's own date only (spec 5.3).
        const mealDays =
          rows.length === 0
            ? []
            : decodeRows(
                'meals',
                await t.all<Record<string, unknown>>('SELECT * FROM meals WHERE household_id = ? AND meal_type = ? AND date > ? ORDER BY date', [
                  meal.household_id,
                  meal.meal_type,
                  meal.date,
                ])
              )
                .filter((m) => m.member_ids.length === 0 || meal.member_ids.length === 0 || m.member_ids.some((id) => meal.member_ids.includes(id)))
                .map((m) => m.date)
        const plan = makeRepeatPlan(
          {
            id: meal.id,
            date: meal.date,
            household_id: meal.household_id,
            meal_type: meal.meal_type as MealSeriesRecord['meal_type'],
            title: meal.title,
            recipe_id: meal.recipe_id,
            first_dish_id: meal.first_dish_id,
            extra_dishes: meal.extra_dishes,
            member_ids: meal.member_ids,
          },
          rule,
          rows,
          new Date().toISOString(),
          mealDays
        )
        if (plan.kind === 'existing') return { created: false, id: plan.member?.id ?? plan.rootId }
        await applyWrites(t, [...plan.deleteIds.map((id) => ({ kind: 'delete' as const, id })), { kind: 'upsert', row: plan.row }])
        return { created: true, id: plan.row.id }
      })
      if (outcome.created) emit('meal_series')
      return { created: outcome.created, series: await get(outcome.id) }
    },
  }
}
