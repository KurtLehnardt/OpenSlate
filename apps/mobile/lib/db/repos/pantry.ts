/**
 * Pantry repository (pantry_items, local-only; the sync triggers installed by
 * migration v2 log its writes). The merge rule, the key version and the
 * re-key live in ../pantry-keys.ts; the contract is in PantryRepo (types.ts).
 */
import type { Driver } from '../driver'
import { emit } from '../bus'
import { decodeRow, decodeRows, type PantryItemPatch, type PantryItemRecord } from '../rows'
import { generateId } from '../../utils'
import { assertDateKey, pantryNameKey } from '../../pantry-key'
import {
  foldDuplicates,
  looksNumeric,
  mergePantryFields,
  parseQuantityText,
  setPantryFields,
  syncPantryKeys,
  type PantryFields,
  type PantrySet,
} from '../pantry-keys'
import type { PantryRepo } from './types'

type Raw = Record<string, unknown>

export const MAX_PANTRY_NAME = 200
export const MAX_PANTRY_QUANTITY_TEXT = 40
export const MAX_PANTRY_UNIT = 40
export const MAX_PANTRY_CATEGORY = 60
export const MAX_EXPIRING_DAYS = 3650

const hasNul = (s: string) => s.includes('\u0000')

/**
 * A trimmed, length-capped optional text field. undefined stays undefined
 * ("not given"); null and blank are null ("clear"). Text with NUL is refused.
 */
function optionalText(value: unknown, field: string, max: number): string | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null
  if (typeof value !== 'string') throw new TypeError(`pantry.${field} must be a string or null`)
  const t = value.trim()
  if (t === '') return null
  if (hasNul(t)) throw new RangeError(`pantry.${field} must not contain a NUL character`)
  if (t.length > max) throw new RangeError(`pantry.${field} is too long (${t.length} > ${max} characters)`)
  return t
}

function validateQuantity(value: unknown): string | null | undefined {
  const q = optionalText(value, 'quantity', MAX_PANTRY_QUANTITY_TEXT)
  if (typeof q === 'string' && looksNumeric(q) && parseQuantityText(q) === null) {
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
  if (hasNul(name)) throw new RangeError('pantry.name must not contain a NUL character')
  if (name.length > MAX_PANTRY_NAME) {
    throw new RangeError(`pantry.name is too long (${name.length} > ${MAX_PANTRY_NAME} characters)`)
  }
  if (pantryNameKey(name) === '') throw new RangeError('pantry.name needs at least one letter or digit')
  return name
}

function validateDate(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return value
  assertDateKey(value, 'pantry.expires_on')
  return value
}

function validateStaple(value: unknown): boolean | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') throw new TypeError('pantry.is_staple must be a boolean')
  return value
}

/** The optional fields of an upsert or patch, validated; undefined = not given, null = clear. */
function validateFields(input: PantryItemPatch): PantrySet {
  return {
    quantity: validateQuantity(input.quantity),
    unit: optionalText(input.unit, 'unit', MAX_PANTRY_UNIT),
    category: optionalText(input.category, 'category', MAX_PANTRY_CATEGORY),
    expires_on: validateDate(input.expires_on),
    is_staple: validateStaple(input.is_staple),
  }
}

/** The 'YYYY-MM-DD' key `days` after `today` (UTC arithmetic, so DST cannot interfere). */
function addDays(today: string, days: number): string {
  const [y, m, d] = today.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

const getIn = async (t: Driver, id: string): Promise<PantryItemRecord | null> => {
  const raw = await t.get<Raw>('SELECT * FROM pantry_items WHERE id = ?', [id])
  return raw ? decodeRow('pantry_items', raw) : null
}

const writeFields = (t: Driver, id: string, f: PantryFields) =>
  t.run('UPDATE pantry_items SET quantity = ?, unit = ?, category = ?, expires_on = ?, is_staple = ? WHERE id = ?', [
    f.quantity,
    f.unit,
    f.category,
    f.expires_on,
    f.is_staple ? 1 : 0,
    id,
  ])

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
      const mode = input.mode ?? 'add'
      if (mode !== 'add' && mode !== 'set') throw new TypeError(`pantry.upsert mode must be 'add' or 'set'`)
      const given = validateFields(input)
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
          const m = mode === 'set' ? setPantryFields(current, given) : mergePantryFields(current, given)
          await writeFields(t, current.id, m)
          return (await getIn(t, current.id))!
        }
        // A supplied id that is already taken (by an item with another name) is
        // ignored, as meals.upsertSlot ignores the id of an occupied slot.
        const wanted = input.id
        const id = wanted && !(await t.get('SELECT 1 FROM pantry_items WHERE id = ?', [wanted])) ? wanted : generateId()
        await t.run(
          `INSERT INTO pantry_items (id, household_id, name, name_key, quantity, unit, category, expires_on, is_staple)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            input.household_id,
            name,
            key,
            given.quantity ?? null,
            given.unit ?? null,
            given.category ?? null,
            given.expires_on ?? null,
            given.is_staple ? 1 : 0,
          ]
        )
        return (await getIn(t, id))!
      })
      emit('pantry_items')
      return item
    },

    async update(id, patch) {
      const name = patch.name === undefined ? undefined : validateName(patch.name)
      const given = validateFields(patch)
      const item = await d.tx(async (t) => {
        await syncPantryKeys(t)
        const cur = await getIn(t, id)
        if (!cur) return null
        const fields = setPantryFields(cur, given)
        const newName = name ?? cur.name
        const newKey = name === undefined ? cur.name_key : pantryNameKey(name)
        const other =
          newKey === cur.name_key
            ? null
            : await t.get<Raw>('SELECT * FROM pantry_items WHERE household_id = ? AND name_key = ? AND id <> ?', [
                cur.household_id,
                newKey,
                id,
              ])
        if (!other) {
          await t.run('UPDATE pantry_items SET name = ?, name_key = ? WHERE id = ?', [newName, newKey, id])
          await writeFields(t, id, fields)
          return (await getIn(t, id))!
        }
        // The new name is another item's: they are one item now. Fold the two
        // (the oldest keeps its id and name; see pantry-keys.ts), then apply the
        // patch's stated values on top, so what the caller set is what is stored
        // (quantity 0, a cleared category, a replaced expiry, staple off) and
        // the fold only decides what the patch left out.
        const mine = { ...cur, name: newName, name_key: newKey, ...fields, updated_at: '\uffff' }
        const { survivor, fields: merged, losers } = foldDuplicates([decodeRow('pantry_items', other), mine], (r) => r)
        for (const l of losers) await t.run('DELETE FROM pantry_items WHERE id = ?', [l.id])
        await t.run('UPDATE pantry_items SET name = ?, name_key = ? WHERE id = ?', [survivor.name, newKey, survivor.id])
        await writeFields(t, survivor.id, setPantryFields(merged, given))
        return (await getIn(t, survivor.id))!
      })
      if (item) emit('pantry_items')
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
