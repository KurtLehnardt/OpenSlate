import type { Driver, SqlValue } from '../driver'
import { emit } from '../bus'
import { decodeRow, decodeRows, encodeRow, type MealRecord } from '../rows'
import { generateId } from '../../utils'
import type { MealsRepo, Patch } from './types'

const MEAL_ORDER = `ORDER BY date ASC,
  CASE meal_type WHEN 'breakfast' THEN 0 WHEN 'lunch' THEN 1 WHEN 'dinner' THEN 2 ELSE 3 END ASC,
  id ASC`

/** Meals repository: one meal per (household, date, meal_type) slot. */
export function createMealsRepo(d: Driver): MealsRepo {
  const get = async (id: string): Promise<MealRecord | null> => {
    const row = await d.get<Record<string, unknown>>('SELECT * FROM meals WHERE id = ?', [id])
    return row ? decodeRow('meals', row) : null
  }

  return {
    get,

    async create(input) {
      const cols = encodeRow('meals', { ...input, id: input.id ?? generateId() })
      const names = Object.keys(cols)
      await d.run(
        `INSERT INTO meals (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
        names.map((n) => cols[n])
      )
      emit('meals')
      return (await get(cols.id as string))!
    },

    async update(id, patch: Patch<MealRecord>) {
      const cols = encodeRow('meals', { ...patch, id: undefined, created_at: undefined })
      const names = Object.keys(cols)
      if (names.length > 0) {
        const res = await d.run(
          `UPDATE meals SET ${names.map((n) => `${n} = ?`).join(', ')} WHERE id = ?`,
          [...names.map((n) => cols[n] as SqlValue), id]
        )
        if (res.changes > 0) emit('meals')
      }
      return get(id)
    },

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
      // Not wrapped in a transaction: the upsert is one statement and the
      // read-back is by slot, so a concurrent writer cannot make it miss.
      await d.run(
        `INSERT INTO meals (id, household_id, date, meal_type, title, recipe_id)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (household_id, date, meal_type)
         DO UPDATE SET title = excluded.title, recipe_id = excluded.recipe_id`,
        [input.id ?? generateId(), input.household_id, input.date, input.meal_type, input.title, input.recipe_id ?? null]
      )
      emit('meals')
      const row = await d.get<Record<string, unknown>>(
        'SELECT * FROM meals WHERE household_id = ? AND date = ? AND meal_type = ?',
        [input.household_id, input.date, input.meal_type]
      )
      return decodeRow('meals', row!)
    },
  }
}
