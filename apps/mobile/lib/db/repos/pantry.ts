/**
 * Pantry repository (pantry_items, local-only; the sync triggers installed by
 * migration v2 log its writes). The merge rule, the key version and the
 * re-key live in ../pantry-keys.ts; the contract is in PantryRepo (types.ts).
 */
import type { Driver } from '../driver'
import { emit } from '../bus'
import { decodeRow, decodeRows, type PantryItemRecord } from '../rows'
import { generateId } from '../../utils'
import { assertDateKey, pantryNameKey } from '../../pantry-key'
import { looksNumeric, mergePantryFields, parseQuantityText, syncPantryKeys } from '../pantry-keys'
import type { PantryRepo } from './types'

type Raw = Record<string, unknown>

export const MAX_PANTRY_NAME = 200
export const MAX_PANTRY_QUANTITY_TEXT = 40
export const MAX_PANTRY_UNIT = 40
export const MAX_PANTRY_CATEGORY = 60
export const MAX_EXPIRING_DAYS = 3650

/** A trimmed, length-capped optional text field; blank is null. */
function optionalText(value: unknown, field: string, max: number): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw new TypeError(`pantry.${field} must be a string or null`)
  const t = value.trim()
  if (t === '') return null
  if (t.length > max) throw new RangeError(`pantry.${field} is too long (${t.length} > ${max} characters)`)
  return t
}

function validateQuantity(value: unknown): string | null {
  const q = optionalText(value, 'quantity', MAX_PANTRY_QUANTITY_TEXT)
  if (q !== null && looksNumeric(q) && parseQuantityText(q) === null) {
    throw new RangeError(
      `pantry.quantity ${JSON.stringify(q)} is not a valid amount (a finite number from 0 up, such as "2", "1/2" or "1 1/2", or free text such as "a pinch")`
    )
  }
  return q
}

function validateName(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('pantry.name must be a string')
  const name = value.trim()
  if (name === '') throw new RangeError('pantry.name is required')
  if (name.length > MAX_PANTRY_NAME) {
    throw new RangeError(`pantry.name is too long (${name.length} > ${MAX_PANTRY_NAME} characters)`)
  }
  if (pantryNameKey(name) === '') throw new RangeError('pantry.name needs at least one letter or digit')
  return name
}

function validateDate(value: unknown): string | null {
  if (value === undefined || value === null) return null
  assertDateKey(value, 'pantry.expires_on')
  return value
}

/** The 'YYYY-MM-DD' key `days` after `today` (UTC arithmetic, so DST cannot interfere). */
function addDays(today: string, days: number): string {
  const [y, m, d] = today.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

export function createPantryRepo(d: Driver): PantryRepo {
  const get = async (id: string): Promise<PantryItemRecord | null> => {
    const raw = await d.get<Raw>('SELECT * FROM pantry_items WHERE id = ?', [id])
    return raw ? decodeRow('pantry_items', raw) : null
  }

  return {
    get,

    async list(householdId) {
      return decodeRows(
        'pantry_items',
        await d.all<Raw>('SELECT * FROM pantry_items WHERE household_id = ? ORDER BY name COLLATE NOCASE, id', [
          householdId,
        ])
      )
    },

    async upsert(input) {
      const name = validateName(input.name)
      const incoming = {
        quantity: validateQuantity(input.quantity),
        unit: optionalText(input.unit, 'unit', MAX_PANTRY_UNIT),
        category: optionalText(input.category, 'category', MAX_PANTRY_CATEGORY),
        expires_on: validateDate(input.expires_on),
        is_staple: input.is_staple === undefined ? undefined : input.is_staple === true,
      }
      if (input.is_staple !== undefined && typeof input.is_staple !== 'boolean') {
        throw new TypeError('pantry.is_staple must be a boolean')
      }
      const key = pantryNameKey(name)

      const item = await d.tx(async (t) => {
        // Re-keys first if the stored keys are from another key version, and
        // stamps the version on the first write.
        await syncPantryKeys(t)
        const existing = await t.get<Raw>('SELECT * FROM pantry_items WHERE household_id = ? AND name_key = ?', [
          input.household_id,
          key,
        ])
        if (existing) {
          const current = decodeRow('pantry_items', existing)
          const m = mergePantryFields(current, incoming)
          await t.run(
            'UPDATE pantry_items SET quantity = ?, unit = ?, category = ?, expires_on = ?, is_staple = ? WHERE id = ?',
            [m.quantity, m.unit, m.category, m.expires_on, m.is_staple ? 1 : 0, current.id]
          )
          return decodeRow('pantry_items', (await t.get<Raw>('SELECT * FROM pantry_items WHERE id = ?', [current.id]))!)
        }
        const id = input.id ?? generateId()
        await t.run(
          `INSERT INTO pantry_items (id, household_id, name, name_key, quantity, unit, category, expires_on, is_staple)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            input.household_id,
            name,
            key,
            incoming.quantity,
            incoming.unit,
            incoming.category,
            incoming.expires_on,
            incoming.is_staple ? 1 : 0,
          ]
        )
        return decodeRow('pantry_items', (await t.get<Raw>('SELECT * FROM pantry_items WHERE id = ?', [id]))!)
      })
      emit('pantry_items')
      return item
    },

    async remove(id) {
      const res = await d.run('DELETE FROM pantry_items WHERE id = ?', [id])
      if (res.changes > 0) emit('pantry_items')
      return res.changes > 0
    },

    async expiringSoon(householdId, days, today) {
      if (!Number.isInteger(days) || days < 0 || days > MAX_EXPIRING_DAYS) {
        throw new RangeError(`pantry.expiringSoon days must be a whole number from 0 to ${MAX_EXPIRING_DAYS}`)
      }
      assertDateKey(today, 'pantry.expiringSoon today')
      return decodeRows(
        'pantry_items',
        await d.all<Raw>(
          `SELECT * FROM pantry_items
            WHERE household_id = ? AND expires_on IS NOT NULL AND expires_on <= ?
            ORDER BY expires_on, name COLLATE NOCASE, id`,
          [householdId, addDays(today, days)]
        )
      )
    },
  }
}
