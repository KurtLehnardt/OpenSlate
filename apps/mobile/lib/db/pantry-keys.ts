/**
 * Pantry merge rules and name-key versioning. Pure SQL and arithmetic over a
 * Driver: no React Native imports, so repos, backup and tests all use it.
 *
 * ---------------------------------------------------------------------------
 * The merge rule (one rule, used by pantry.upsert, the re-key and restore)
 * ---------------------------------------------------------------------------
 * Two rows (or an upsert onto a row) with the same name_key are ONE item.
 * `existing` is the row that stays; `incoming` is what is folded into it.
 *
 *   name       the existing row's display name stays (identity is name_key).
 *   quantity   incoming has none (null, undefined, blank): existing quantity
 *   + unit     and unit stay. Existing has none: incoming's are taken.
 *              An incoming bare number counts in the existing unit ("2 kg"
 *              plus "3" is 5 kg), so a missing unit never drops the unit.
 *              Both are plain numbers ("2", "1/2", "1 1/2", "0.5") with
 *              compatible units: they ADD, converting within a unit family
 *              (1 cup + 2 tbsp = 1.125 cup; 500 g + 1 kg = 1.5 kg) and
 *              keeping the larger unit; a bare count adds to a bare count.
 *              Anything else cannot be added ("a pinch", cups + cans, a
 *              count + a weight): the incoming amount REPLACES the existing
 *              one (the newest statement wins) rather than inventing a sum.
 *   expires_on the EARLIER of the two dates; a missing date never hides a
 *              known one. Soonest-expiry is the safe reading ("use this
 *              first"), and the planner reads expiry only as a priority hint.
 *   category   incoming's when given, else existing's.
 *   is_staple  upsert: incoming's when given (so a caller can switch it off),
 *              else existing's. Duplicate merge (re-key, restore): OR of both,
 *              so a duplicate never silently un-stocks a staple.
 *
 * That is mode 'add' (the default of pantry.upsert). Mode 'set' (pantry.upsert
 * with mode 'set', and pantry.update) states the new value instead: each given
 * field REPLACES the stored one (quantity 0 included, a lower amount, expiry
 * replaced and not min'd), null clears quantity, unit, category or expiry, and
 * an omitted (undefined) field is kept. A quantity given without a unit keeps
 * the unit; clearing the quantity clears the unit unless one is given.
 *
 * When duplicates are merged outside an upsert (re-key, restore, a rename that
 * collides) the survivor is the oldest row (created_at, then id): it keeps its
 * id and name. The fields are folded in order of updated_at (oldest edit
 * first, ties by age), so where the rule says "the new one wins" (a replaced
 * amount, a category) the most recently edited duplicate wins.
 *
 * change_log: the re-key and its merges are NOT removed from change_log (unlike
 * a migration step, which every device runs identically). Duplicates exist on
 * one device and can already be in a future cloud copy; the 'D' of a folded
 * duplicate and the 'U' of the re-keyed survivor are what make that copy
 * converge, and dropping them could leave a ghost row that collides with the
 * survivor's new key in the cloud's own UNIQUE (household_id, name_key). The
 * cost, a few redundant U rows, is collapsed by compactChangeLog.
 *
 * ---------------------------------------------------------------------------
 * Key version
 * ---------------------------------------------------------------------------
 * name_key is ingredientStorageKey(name) (INGREDIENT_KEY_VERSION.storage).
 * kv KV_KEYS.pantryKeyVersion ('pantry.keyVersion') records the version the stored keys were made with.
 * syncPantryKeys (inside a transaction) compares it with the running
 * version: when it differs, or is absent while rows exist, every row is
 * re-keyed and rows whose keys now collide are merged, then the version is
 * stored. It runs at startup (lib/db/client.ts) and before every pantry
 * write, so the first write stamps the version. Restore recomputes keys from
 * names and stamps the version too.
 */
import { INGREDIENT_KEY_VERSION, canonicalUnit, mergeQuantities } from '@skylite/shared'
import type { Driver } from './driver'
import { pantryNameKey } from '../pantry-key'
import type { PantryItemRecord } from './rows'
import { decodeRows } from './rows'
import { emit } from './bus'
import { KV_KEYS } from './kv-keys'


export type PantryFields = Pick<PantryItemRecord, 'quantity' | 'unit' | 'category' | 'expires_on' | 'is_staple'>

// --- Quantity text --------------------------------------------------------------

const DECIMAL = /^(?:\d+(?:\.\d+)?|\.\d+)$/
const FRACTION = /^(\d+)\/(\d+)$/
const MIXED = /^(\d+) +(\d+)\/(\d+)$/
/** Text that reads as a number, so it must BE a valid one ("1e999", "Infinity", "-2", "1/0" are rejected). */
const NUMERIC_LOOKING = /^[+-]?(?:(?:\d[\d.]*|\.\d+)(?:e[+-]?\d+)?|infinity|nan)$|^\d+(?: +\d+)?\/\d+$/i

/** Largest quantity accepted (matches the shared unit module's own limit order of magnitude). */
export const MAX_PANTRY_QUANTITY = 1e9

/**
 * The number a quantity text states ("2", "0.5", "1/2", "1 1/2"), or null for
 * free text ("a pinch") and for anything not finite or not below
 * MAX_PANTRY_QUANTITY (a zero denominator included).
 */
export function parseQuantityText(text: string): number | null {
  const t = text.trim()
  let n: number
  let m: RegExpExecArray | null
  if (DECIMAL.test(t)) n = Number(t)
  else if ((m = FRACTION.exec(t))) n = Number(m[2]) === 0 ? NaN : Number(m[1]) / Number(m[2])
  else if ((m = MIXED.exec(t))) n = Number(m[3]) === 0 ? NaN : Number(m[1]) + Number(m[2]) / Number(m[3])
  else return null
  return Number.isFinite(n) && n >= 0 && n < MAX_PANTRY_QUANTITY ? n : null
}

/** True when `text` looks like a number (so it has to parse as one). */
export const looksNumeric = (text: string): boolean => NUMERIC_LOOKING.test(text.trim())

/** A quantity as stored text: up to 6 decimals, no exponent, no trailing zeros. */
export function formatQuantityText(n: number): string {
  const fixed = n.toFixed(6)
  let end = fixed.length
  while (end > 0 && fixed[end - 1] === '0') end--
  if (fixed[end - 1] === '.') end--
  return fixed.slice(0, end)
}

// --- Merge ---------------------------------------------------------------------

const present = (s: string | null | undefined): s is string => typeof s === 'string' && s.trim() !== ''

interface Amount {
  quantity: string | null
  unit: string | null
}

/** Add two numeric amounts when their units are compatible; null when they cannot be added. */
function addAmounts(a: number, ua: string | null, b: number, ub: string | null): Amount | null {
  if (a === 0) return { quantity: formatQuantityText(b), unit: ub }
  if (b === 0) return { quantity: formatQuantityText(a), unit: ua }
  const ca = ua === null ? null : canonicalUnit(ua)
  const cb = ub === null ? null : canonicalUnit(ub)
  if ((ua !== null && ca === null) || (ub !== null && cb === null)) {
    // A unit the shared module does not know: add only when both are the same word.
    if (ua !== null && ub !== null && ua.trim().toLowerCase() === ub.trim().toLowerCase()) {
      return { quantity: formatQuantityText(a + b), unit: ua }
    }
    return null
  }
  const merged = mergeQuantities({ quantity: a, unit: ca }, { quantity: b, unit: cb })
  if (merged.length !== 1 || merged[0].quantity === null) return null
  return { quantity: formatQuantityText(merged[0].quantity), unit: merged[0].unit }
}

function mergeAmount(existing: Amount, incoming: Amount): Amount {
  if (!present(incoming.quantity)) return existing
  if (!present(existing.quantity)) return incoming
  const a = parseQuantityText(existing.quantity)
  const b = parseQuantityText(incoming.quantity)
  if (a !== null && b !== null) {
    // A bare number is in the unit the item is already counted in.
    const unit = incoming.unit ?? existing.unit
    const sum = addAmounts(a, existing.unit, b, unit)
    if (sum) return sum
  }
  return incoming
}

const earlier = (a: string | null, b: string | null): string | null => (a === null ? b : b === null ? a : a <= b ? a : b)

/** Fold `incoming` (upsert input; absent fields are undefined/null) into `existing`. See the header for the rule. */
export function mergePantryFields(existing: PantryFields, incoming: Partial<PantryFields>): PantryFields {
  const amount = mergeAmount(
    { quantity: existing.quantity, unit: existing.unit },
    { quantity: incoming.quantity ?? null, unit: incoming.unit ?? null }
  )
  return {
    quantity: amount.quantity,
    unit: amount.unit,
    category: incoming.category ?? existing.category,
    expires_on: earlier(existing.expires_on, incoming.expires_on ?? null),
    is_staple: incoming.is_staple ?? existing.is_staple,
  }
}

/** What a 'set' states: undefined keeps the stored value, null clears it. */
export interface PantrySet {
  quantity?: string | null
  unit?: string | null
  category?: string | null
  expires_on?: string | null
  is_staple?: boolean
}

/** Mode 'set': replace each given field (see the header). */
export function setPantryFields(existing: PantryFields, patch: PantrySet): PantryFields {
  const quantity = patch.quantity === undefined ? existing.quantity : patch.quantity
  // Clearing the quantity clears its unit, unless the caller gives one.
  const unit = patch.unit !== undefined ? patch.unit : patch.quantity === null ? null : existing.unit
  return {
    quantity,
    unit: quantity === null && patch.unit === undefined ? null : unit,
    category: patch.category === undefined ? existing.category : patch.category,
    expires_on: patch.expires_on === undefined ? existing.expires_on : patch.expires_on,
    is_staple: patch.is_staple === undefined ? existing.is_staple : patch.is_staple,
  }
}

/** Merge two stored duplicates (re-key, restore): as mergePantryFields, but is_staple is the OR. */
export function mergeDuplicateFields(existing: PantryFields, duplicate: PantryFields): PantryFields {
  return { ...mergePantryFields(existing, duplicate), is_staple: existing.is_staple || duplicate.is_staple }
}

/** Oldest first: created_at, then id. The survivor of a duplicate group is the first. */
export const byAge = (a: { created_at?: unknown; id?: unknown }, b: { created_at?: unknown; id?: unknown }): number => {
  const ca = String(a.created_at ?? '')
  const cb = String(b.created_at ?? '')
  if (ca !== cb) return ca < cb ? -1 : 1
  const ia = String(a.id ?? '')
  const ib = String(b.id ?? '')
  return ia < ib ? -1 : ia > ib ? 1 : 0
}

interface Aged {
  id?: unknown
  created_at?: unknown
  updated_at?: unknown
}

/**
 * Fold a group of rows with one name_key into one: the oldest (byAge) is the
 * survivor and keeps its id and name; the fields are folded in order of
 * updated_at (oldest first, ties by age) with mergeDuplicateFields, so the
 * most recent edit wins a replaced amount or a category. `losers` are to be
 * deleted.
 */
export function foldDuplicates<T extends Aged>(
  rows: readonly T[],
  fieldsOf: (row: T) => PantryFields
): { survivor: T; fields: PantryFields; losers: T[] } {
  const byCreated = [...rows].sort(byAge)
  const byEdit = [...rows].sort((a, b) => {
    const ua = String(a.updated_at ?? '')
    const ub = String(b.updated_at ?? '')
    return ua !== ub ? (ua < ub ? -1 : 1) : byAge(a, b)
  })
  let fields = fieldsOf(byEdit[0])
  for (const r of byEdit.slice(1)) fields = mergeDuplicateFields(fields, fieldsOf(r))
  return { survivor: byCreated[0], fields, losers: byCreated.slice(1) }
}

/**
 * The name_key a row is parked on while keys are swapped. It starts with '#',
 * which pantryNameKey never outputs (punctuation becomes a space), and has no
 * NUL: expo-sqlite on iOS binds text by C string and cuts it at the first NUL.
 */
export const parkedKey = (id: string): string => `#rekey:${id}`

// --- Key version ------------------------------------------------------------------

const currentVersion = () => String(INGREDIENT_KEY_VERSION.storage)

/**
 * Re-key every pantry row with pantryNameKey and merge rows whose keys now
 * collide. Call inside a transaction. A name that no longer yields a key keeps
 * its old key (so it still collides and merges correctly instead of breaking
 * the UNIQUE index). Returns how many rows changed key and how many were
 * folded into another.
 */
export async function rekeyPantry(t: Driver): Promise<{ rekeyed: number; merged: number }> {
  const rows = decodeRows(
    'pantry_items',
    await t.all<Record<string, unknown>>('SELECT * FROM pantry_items ORDER BY created_at, id')
  ).sort(byAge)

  const groups = new Map<string, { key: string; rows: PantryItemRecord[] }>()
  for (const r of rows) {
    const key = pantryNameKey(r.name) || r.name_key
    const gk = JSON.stringify([r.household_id, key])
    const g = groups.get(gk)
    if (g) g.rows.push(r)
    else groups.set(gk, { key, rows: [r] })
  }

  let rekeyed = 0
  let merged = 0
  const finals: { id: string; key: string; fields: PantryFields }[] = []
  for (const { key, rows: members } of groups.values()) {
    const { survivor, fields, losers } = foldDuplicates(members, (r) => r)
    for (const dup of losers) await t.run('DELETE FROM pantry_items WHERE id = ?', [dup.id])
    merged += losers.length
    const keyChanged = survivor.name_key !== key
    if (keyChanged) rekeyed++
    if (keyChanged || losers.length > 0) finals.push({ id: survivor.id, key, fields })
  }

  // Two phases: UNIQUE is checked per statement, so a swap (a -> b while b -> a)
  // would collide. Park the changing rows on a key no name can produce first.
  for (const f of finals) {
    await t.run('UPDATE pantry_items SET name_key = ? WHERE id = ?', [parkedKey(f.id), f.id])
  }
  for (const f of finals) {
    await t.run(
      'UPDATE pantry_items SET name_key = ?, quantity = ?, unit = ?, category = ?, expires_on = ?, is_staple = ? WHERE id = ?',
      [f.key, f.fields.quantity, f.fields.unit, f.fields.category, f.fields.expires_on, f.fields.is_staple ? 1 : 0, f.id]
    )
  }
  return { rekeyed, merged }
}

/**
 * Bring the stored keys in line with the running key version, then stamp it.
 * Call inside a transaction (a nested call is a savepoint). A no-op costs one
 * kv read.
 */
export async function syncPantryKeys(t: Driver): Promise<{ rekeyed: number; merged: number }> {
  const stored = await t.get<{ value: string }>('SELECT value FROM kv WHERE key = ?', [KV_KEYS.pantryKeyVersion])
  const current = currentVersion()
  if (stored?.value === current) return { rekeyed: 0, merged: 0 }
  const count = (await t.get<{ n: number }>('SELECT COUNT(*) AS n FROM pantry_items'))?.n ?? 0
  const result = count > 0 ? await rekeyPantry(t) : { rekeyed: 0, merged: 0 }
  await t.run('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [
    KV_KEYS.pantryKeyVersion,
    current,
  ])
  return result
}

/**
 * Startup check: re-key and merge in one transaction when the stored version
 * differs. Emits 'pantry_items' when rows changed.
 */
export async function ensurePantryKeys(d: Driver): Promise<{ rekeyed: number; merged: number }> {
  const result = await d.tx((t) => syncPantryKeys(t))
  if (result.rekeyed > 0 || result.merged > 0) emit('pantry_items')
  return result
}
