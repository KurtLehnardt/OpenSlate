import type { Driver, SqlValue } from '../driver'
import { emit } from '../bus'
import { decodeRow, decodeRows, encodeRow, parseJson, type MealRecord, type MealSeriesRecord } from '../rows'
import { BackupError, checkSemantics, type BackupRow } from '../row-validator'
import { generateId } from '../../utils'
import { dateKeyDiffDays } from '../../meal-event-time'
import { shiftWallClock } from '../../recurrence'
import { categoriesOf, categoryName } from '../../meal-plan/categories'
import {
  MAX_DISHES,
  TOO_MANY_DISHES_MESSAGE,
  cleanDishTitle,
  dishColumns,
  dishTitleProblem,
  dishesOf,
  normaliseMealMembers,
  sameDishTitles,
  withUniqueIds,
  type Dish,
  type DishInput,
} from '../../meal-dishes'
import { EVENT_ASSIGNEES, writeMembers } from './assignees'
import { retitleMealEvent } from './events'
import type { MealsRepo, Patch } from './types'

const MEAL_ORDER = `ORDER BY date ASC,
  CASE meal_type WHEN 'breakfast' THEN 0 WHEN 'lunch' THEN 1 WHEN 'dinner' THEN 2 ELSE 3 END ASC,
  id ASC`

// ---------------------------------------------------------------------------
// Helpers shared with the meal_series repository (meal-series.ts)
// ---------------------------------------------------------------------------

/**
 * Refuse a row the row validator (lib/db/row-validator.ts, shared by restore
 * and sync) would refuse, before it is written: a row written here must
 * restore from a backup and apply on another device. The repositories check
 * every limit with a message first; this is the last line, so its message
 * names the rule rather than speaking to the family.
 */
export function assertValidMealRow(table: 'meals' | 'meal_series', rec: Partial<MealRecord> | Partial<MealSeriesRecord>): void {
  const row = encodeRow(table, rec as never) as BackupRow
  try {
    checkSemantics(table, row)
  } catch (e) {
    if (e instanceof BackupError) throw new Error(`Refused to write an invalid ${table} row: ${e.detail ?? e.message}`)
    throw e
  }
}

/** The household's display name for a category ("Supper"), the fallback of a blank dish title. */
export async function categoryFallback(d: Driver, householdId: string, mealType: string): Promise<string> {
  const hh = await d.get<{ settings: string | null }>('SELECT settings FROM households WHERE id = ?', [householdId])
  return categoryName(categoriesOf(parseJson<unknown>(hh?.settings ?? null, null)), mealType)
}

/** A meal by id, read on the driver given (a transaction's). */
export async function readMeal(d: Driver, id: string): Promise<MealRecord | null> {
  const row = await d.get<Record<string, unknown>>('SELECT * FROM meals WHERE id = ?', [id])
  return row ? decodeRow('meals', row) : null
}

/** The meal in a slot, read on the driver given. */
export async function readMealAt(d: Driver, householdId: string, date: string, mealType: string): Promise<MealRecord | null> {
  const row = await d.get<Record<string, unknown>>(
    'SELECT * FROM meals WHERE household_id = ? AND date = ? AND meal_type = ?',
    [householdId, date, mealType]
  )
  return row ? decodeRow('meals', row) : null
}

/**
 * Set the members of meal `mealId`'s linked event (if it has one) to the
 * meal's members, copying only ids that name a member row of the household:
 * a member id can arrive by sync while its member record waits in quarantine,
 * and setMembers refuses unknown ids (spec 8). Resolves whether anything changed.
 */
export async function followEventMembers(d: Driver, mealId: string, memberIds: readonly string[]): Promise<boolean> {
  const event = await d.get<{ id: string; household_id: string }>('SELECT id, household_id FROM events WHERE meal_id = ?', [mealId])
  if (!event) return false
  let known = new Set<string>()
  if (memberIds.length > 0) {
    const rows = await d.all<{ id: string }>(
      `SELECT id FROM members WHERE household_id = ? AND id IN (${memberIds.map(() => '?').join(', ')})`,
      [event.household_id, ...memberIds]
    )
    known = new Set(rows.map((r) => r.id))
  }
  return writeMembers(d, EVENT_ASSIGNEES, event.id, memberIds.filter((id) => known.has(id)))
}

/** What a meal write changed, so the caller emits the right tables. */
export interface MealWriteResult {
  meals: boolean
  events: boolean
  eventMembers: boolean
}

export const emitMealWrite = (r: MealWriteResult): void => {
  if (r.meals) emit('meals')
  if (r.events) emit('events')
  if (r.eventMembers) {
    emit('events')
    emit('event_members')
  }
}

const MUTABLE_MEAL_COLUMNS = ['household_id', 'date', 'meal_type', 'title', 'recipe_id', 'extra_dishes', 'first_dish_id', 'member_ids'] as const

/**
 * Write `after` over the stored `before` (same id), on the driver given (call
 * inside a transaction). Only changed columns are written; the row validator
 * sees the whole new row first. In the same transaction: when the date
 * changed, the linked event moves by the same whole days; when member_ids
 * changed, the event's members follow (followEventMembers); with `retitle`,
 * when the dish titles changed, the event is retitled (never created).
 */
export async function saveMeal(d: Driver, before: MealRecord, after: MealRecord, opts: { retitle: boolean }): Promise<MealWriteResult> {
  const result: MealWriteResult = { meals: false, events: false, eventMembers: false }
  assertValidMealRow('meals', after)
  const enc = encodeRow('meals', after)
  const old = encodeRow('meals', before)
  const names = MUTABLE_MEAL_COLUMNS.filter((n) => enc[n] !== undefined && enc[n] !== old[n])
  if (names.length === 0) return result
  const res = await d.run(`UPDATE meals SET ${names.map((n) => `${n} = ?`).join(', ')} WHERE id = ?`, [
    ...names.map((n) => enc[n] as SqlValue),
    before.id,
  ])
  result.meals = res.changes > 0
  if (names.includes('member_ids')) result.eventMembers = await followEventMembers(d, before.id, after.member_ids)
  if (opts.retitle && !sameDishTitles(dishesOf(before), dishesOf(after))) result.events = await retitleMealEvent(d, before.id)
  if (names.includes('date') && after.date !== before.date) {
    // The meal moved to another day, so its calendar event follows by the same
    // whole days and keeps its time of day (even one the user edited). Done
    // here, where the old date is known, and not guessed at a later replan:
    // upsertForMeal only ever updates the title.
    const event = await d.get<{ id: string; start_time: string; end_time: string | null }>(
      'SELECT id, start_time, end_time FROM events WHERE meal_id = ?',
      [before.id]
    )
    if (event) {
      const ms = dateKeyDiffDays(before.date, after.date) * 86_400_000
      await d.run('UPDATE events SET start_time = ?, end_time = ? WHERE id = ?', [
        shiftWallClock(event.start_time, ms),
        event.end_time === null ? null : shiftWallClock(event.end_time, ms),
        event.id,
      ])
      result.events = true
    }
  }
  return result
}

/** Insert a whole new meal row after the validator has seen it, on the driver given. */
export async function insertMeal(d: Driver, rec: Omit<MealRecord, 'created_at' | 'updated_at'> & Partial<MealRecord>): Promise<void> {
  assertValidMealRow('meals', rec)
  const cols = encodeRow('meals', rec)
  const names = Object.keys(cols)
  await d.run(
    `INSERT INTO meals (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
    names.map((n) => cols[n])
  )
}

/**
 * A new dish title the family typed: control characters removed and trimmed,
 * then refused with a message when blank or over the limit (5.6).
 */
export function typedDishTitle(title: string): string {
  const problem = dishTitleProblem(title)
  if (problem) throw new Error(problem)
  return cleanDishTitle(title)
}

/**
 * The dish list a caller hands in, ready to store: a dish whose id and title
 * are already in `current` keeps its title as stored (a legacy first title is
 * never refused for being kept); any other title is a typed one
 * (typedDishTitle). The repository makes dish ids (5.5): an id that is not
 * one of `current`'s is replaced by a new one, and so is a repeated one; an
 * id of `current` is kept (copying dishes between a series and a meal keeps
 * their ids).
 */
export function preparedDishes(input: readonly DishInput[], current: readonly Dish[]): Dish[] {
  if (input.length > MAX_DISHES) throw new Error(TOO_MANY_DISHES_MESSAGE)
  const known = new Map(current.map((d) => [d.id, d.title]))
  const ours = input.map((d) => (d.id !== undefined && known.has(d.id) ? d : { ...d, id: undefined }))
  return withUniqueIds(ours, [], generateId).map((d) => ({
    id: d.id,
    title: known.get(d.id) === d.title ? d.title : typedDishTitle(d.title),
    recipe_id: d.recipe_id ?? null,
  }))
}

// ---------------------------------------------------------------------------
// The repository
// ---------------------------------------------------------------------------

/**
 * Meals repository: one meal per (household, date, meal_type) slot, with its
 * dishes (title and recipe_id are the first, extra_dishes the others) and its
 * members (docs/specs/meal-planner-depth.md 5.1, 5.4 to 5.6, 8).
 */
export function createMealsRepo(d: Driver): MealsRepo {
  const get = (id: string) => readMeal(d, id)

  /**
   * Change a meal's dish list in one transaction. `change` gets the current
   * dishes and returns the new list; an empty list removes the meal (and its
   * linked event, by cascade). Resolves the meal, or null when it is gone.
   */
  const editDishes = async (mealId: string, change: (dishes: Dish[]) => Dish[]): Promise<MealRecord | null> => {
    let result: MealWriteResult = { meals: false, events: false, eventMembers: false }
    let removed = false
    await d.tx(async (t) => {
      const before = await readMeal(t, mealId)
      if (!before) throw new Error('This meal is no longer planned.')
      const next = change(dishesOf(before))
      if (next.length === 0) {
        removed = (await t.run('DELETE FROM meals WHERE id = ?', [mealId])).changes > 0
        return
      }
      const fallback = await categoryFallback(t, before.household_id, before.meal_type)
      const after = { ...before, ...dishColumns(before.id, next, fallback) }
      result = await saveMeal(t, before, after, { retitle: true })
    })
    if (removed) {
      emit('meals')
      emit('events')
      return null
    }
    emitMealWrite(result)
    return get(mealId)
  }

  /**
   * update(id, patch): the whole new row passes the validator first. In the
   * same transaction, a new date moves the linked event and new member_ids
   * make the event's members follow (existing members only).
   *
   * update never retitles the linked event, even when title or extra_dishes
   * change: a raw patch is a replan's or a sync-like write, and the replan
   * retitles through events.upsertForMeal itself (lib/meal-plan/apply.ts;
   * events-meal.test.ts pins "the title is the replan's job, not update's").
   * Code that changes a meal's dishes for the family uses the dish
   * operations (addDish ... setDishes), which retitle when the titles change.
   */
  const update = async (id: string, patch: Patch<MealRecord>): Promise<MealRecord | null> => {
    let result: MealWriteResult = { meals: false, events: false, eventMembers: false }
    const found = await d.tx(async (t) => {
      const before = await readMeal(t, id)
      if (!before) return false
      const clean = Object.fromEntries(
        Object.entries(patch).filter(([k, v]) => v !== undefined && k !== 'id' && k !== 'created_at' && k !== 'updated_at')
      )
      const after: MealRecord = { ...before, ...clean }
      if (patch.member_ids !== undefined) after.member_ids = normaliseMealMembers(patch.member_ids)
      result = await saveMeal(t, before, after, { retitle: false })
      return true
    })
    if (!found) return null
    emitMealWrite(result)
    return get(id)
  }

  const indexOfDish = (dishes: readonly Dish[], dishId: string): number => {
    const i = dishes.findIndex((x) => x.id === dishId)
    if (i < 0) throw new Error('That dish is no longer in this meal.')
    return i
  }

  return {
    get,

    async create(input) {
      const id = input.id ?? generateId()
      // Without a dish list the title is the first dish, stored as given (as before v11).
      const dishes: Dish[] = input.dishes
        ? preparedDishes(input.dishes, [])
        : [{ id, title: input.title, recipe_id: input.recipe_id ?? null }]
      if (dishes.length === 0) throw new Error('A meal needs at least one dish.')
      // A new meal's first dish has the meal's own id (first_dish_id NULL).
      if (input.dishes) dishes[0] = { ...dishes[0], id }
      await d.tx(async (t) => {
        const fallback = await categoryFallback(t, input.household_id, input.meal_type)
        await insertMeal(t, {
          id,
          household_id: input.household_id,
          date: input.date,
          meal_type: input.meal_type,
          ...dishColumns(id, dishes, fallback),
          member_ids: normaliseMealMembers(input.member_ids ?? []),
        })
      })
      emit('meals')
      return (await get(id))!
    },

    update,

    async remove(id) {
      const res = await d.run('DELETE FROM meals WHERE id = ?', [id])
      if (res.changes === 0) return false
      emit('meals')
      // The meal's linked calendar event (events.meal_id) is deleted by FK cascade.
      emit('events')
      return true
    },

    async listRange(householdId, startDate, endDate) {
      return decodeRows(
        'meals',
        await d.all<Record<string, unknown>>(
          `SELECT * FROM meals WHERE household_id = ? AND date >= ? AND date <= ? ${MEAL_ORDER}`,
          [householdId, startDate, endDate]
        )
      )
    },

    async upsertSlot(input) {
      // The first dish's title is stored as given (meals.title was never
      // validated, and Plan my week writes a recipe's title); later dishes are typed ones.
      const given = input.dishes ?? [{ title: input.title, recipe_id: input.recipe_id ?? null }]
      if (given.length === 0) throw new Error('A meal needs at least one dish.')
      if (given.length > MAX_DISHES) throw new Error(TOO_MANY_DISHES_MESSAGE)
      const [first, ...rest] = given
      // A new dish list is typed text, checked like any dish; the plain title
      // (Plan my week writes a recipe's title) is stored as given, as before v11.
      const firstTitle = input.dishes ? typedDishTitle(first.title) : first.title
      await d.tx(async (t) => {
        const fallback = await categoryFallback(t, input.household_id, input.meal_type)
        const existing = await readMealAt(t, input.household_id, input.date, input.meal_type)
        const id = existing?.id ?? input.id ?? generateId()
        const extras = withUniqueIds(rest, [id], generateId).map((x) => ({ id: x.id, title: typedDishTitle(x.title), recipe_id: x.recipe_id ?? null }))
        const cols = dishColumns(id, [{ id, title: firstTitle, recipe_id: first.recipe_id ?? null }, ...extras], fallback)
        // Replacing a slot's meal: its dishes are the new ones (extra dishes and
        // first_dish_id cleared), and its members stay (spec 9).
        const row = { id, household_id: input.household_id, date: input.date, meal_type: input.meal_type, ...cols }
        assertValidMealRow('meals', { ...row, member_ids: existing?.member_ids ?? normaliseMealMembers(input.member_ids ?? []) })
        const enc = encodeRow('meals', { ...row, member_ids: normaliseMealMembers(input.member_ids ?? []) })
        await t.run(
          `INSERT INTO meals (id, household_id, date, meal_type, title, recipe_id, first_dish_id, extra_dishes, member_ids)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (household_id, date, meal_type)
           DO UPDATE SET title = excluded.title, recipe_id = excluded.recipe_id,
                         first_dish_id = excluded.first_dish_id, extra_dishes = excluded.extra_dishes`,
          [enc.id, enc.household_id, enc.date, enc.meal_type, enc.title, enc.recipe_id, enc.first_dish_id, enc.extra_dishes, enc.member_ids]
        )
      })
      emit('meals')
      return (await readMealAt(d, input.household_id, input.date, input.meal_type))!
    },

    async addDish(mealId, dish) {
      const title = typedDishTitle(dish.title)
      return editDishes(mealId, (dishes) => {
        if (dishes.length >= MAX_DISHES) throw new Error(TOO_MANY_DISHES_MESSAGE)
        const fresh: DishInput = { title, recipe_id: dish.recipe_id ?? null }
        const [added] = withUniqueIds([fresh], [mealId, ...dishes.map((x) => x.id)], generateId)
        return [...dishes, { id: added.id, title, recipe_id: added.recipe_id ?? null }]
      })
    },

    async renameDish(mealId, dishId, title) {
      const clean = typedDishTitle(title)
      return editDishes(mealId, (dishes) => {
        const i = indexOfDish(dishes, dishId)
        return dishes.map((x, j) => (j === i ? { ...x, title: clean } : x))
      })
    },

    async reorderDishes(mealId, orderedIds) {
      return editDishes(mealId, (dishes) => {
        const ids = new Set(orderedIds)
        if (ids.size !== orderedIds.length || orderedIds.length !== dishes.length || !dishes.every((x) => ids.has(x.id))) {
          throw new Error('The dishes changed while you were moving them. Please try again.')
        }
        return orderedIds.map((id) => dishes[indexOfDish(dishes, id)])
      })
    },

    async removeDish(mealId, dishId) {
      return editDishes(mealId, (dishes) => {
        const i = indexOfDish(dishes, dishId)
        // Removing the first dish promotes the second with its id (5.6).
        return dishes.filter((_, j) => j !== i)
      })
    },

    async setDishes(mealId, input) {
      // Never a way to delete: removing a meal goes through removeDish (its
      // last dish) or remove, which the sheet confirms first.
      if (input.length === 0) throw new Error('A meal needs at least one dish.')
      return editDishes(mealId, (dishes) => preparedDishes(input, dishes))
    },

    async setMembers(mealId, memberIds) {
      return update(mealId, { member_ids: normaliseMealMembers(memberIds) })
    },

  }
}
