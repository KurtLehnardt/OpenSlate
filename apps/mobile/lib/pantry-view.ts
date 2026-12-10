/**
 * Pure view-model helpers for the Pantry screen (app/pantry/index.tsx): grouping
 * and search, the expiring-soon rule, the add-line parse into an upsert plan,
 * the edit-draft into a patch, and the confirmation texts. No React Native
 * import, so every rule here is unit-testable under plain node.
 *
 * Dates are 'YYYY-MM-DD' keys. "Today" is always the household's today (see
 * householdTodayKey in lib/dates.ts), never the device's: a pantry item that
 * expires on the 20th is still fine all day on the 20th in the household's
 * timezone, whatever the phone's own zone says.
 */
import { canonicalUnit, formatQuantity, parseIngredientLine } from '@skylite/shared'
import { isDateKey, pantryNameKey } from './pantry-key'
import { formatQuantityText, looksNumeric, parseQuantityText } from './db/pantry-keys'
import {
  MAX_PANTRY_CATEGORY,
  MAX_PANTRY_NAME,
  MAX_PANTRY_QUANTITY_TEXT,
  MAX_PANTRY_UNIT,
} from './db/repos/pantry'
import type { PantryItemPatch, PantryItemRecord } from './db/rows'
import type { PantryUpsertInput } from './db/repos/types'

/**
 * One shared collator for every name sort: localeCompare with options builds a
 * new collator per call, about 40 times slower over a few hundred items.
 */
const collator = new Intl.Collator('en', { sensitivity: 'base' })

/** Items expiring within this many days (and every expired one) are "Expiring soon". */
export const EXPIRING_SOON_DAYS = 7

/** Group title for items with no category. */
export const UNCATEGORIZED = 'Uncategorized'

/** Category chips offered before the household has used any of its own. */
export const COMMON_CATEGORIES: readonly string[] = [
  'Produce',
  'Dairy',
  'Meat',
  'Seafood',
  'Bakery',
  'Frozen',
  'Canned',
  'Dry goods',
  'Spices',
  'Drinks',
]

// --- Dates ----------------------------------------------------------------------

/** The date key `days` after `key` (negative goes back). UTC arithmetic, so DST cannot interfere. */
export function addDaysKey(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

/** Whole days from `today` to `key`: negative once expired, 0 on the day itself. */
export function daysUntil(key: string, today: string): number {
  const [y1, m1, d1] = today.split('-').map(Number)
  const [y2, m2, d2] = key.split('-').map(Number)
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000)
}

/** The date key `years` after `key`; 29 February in a non-leap year becomes 28 February. */
export function addYearsKey(key: string, years: number): string {
  const [y, m, d] = key.split('-').map(Number)
  const moved = new Date(Date.UTC(y + years, m - 1, d))
  const day = moved.getUTCMonth() === m - 1 ? d : 28
  return new Date(Date.UTC(y + years, m - 1, day)).toISOString().slice(0, 10)
}

/** Expiry dates accepted: a year back (an item already past its date) to five years ahead. */
export const EXPIRY_PAST_YEARS = 1
export const EXPIRY_FUTURE_YEARS = 5

export function expiryRange(today: string): { min: string; max: string } {
  return { min: addYearsKey(today, -EXPIRY_PAST_YEARS), max: addYearsKey(today, EXPIRY_FUTURE_YEARS) }
}

/**
 * Why a typed expiry cannot be used, or null when it can (including blank).
 * Needs a real YYYY-MM-DD date inside expiryRange(today); a year typed with
 * a slip ("2062-12-20") is caught here instead of hiding the item for decades.
 */
export function expiryProblem(text: string, today: string): string | null {
  const t = text.trim()
  if (t === '') return null
  if (!isDateKey(t)) return 'Use the date format YYYY-MM-DD, for example 2026-12-20.'
  const { min, max } = expiryRange(today)
  if (t < min || t > max) return `Pick a date between ${min} and ${max}.`
  return null
}

/** A hint (not an error) for a typed expiry that has already passed, else null. */
export function expiryHint(text: string, today: string): string | null {
  const t = text.trim()
  if (expiryProblem(t, today) !== null || t === '' || t >= today) return null
  return 'That date has passed, so the item will show as expired.'
}

export type ExpiryStatus = 'none' | 'ok' | 'soon' | 'today' | 'expired'

/** How urgent an expiry is. 'today' counts as still good (it expires at the end of the day). */
export function expiryStatus(
  expiresOn: string | null,
  today: string,
  days: number = EXPIRING_SOON_DAYS
): ExpiryStatus {
  if (!expiresOn) return 'none'
  const left = daysUntil(expiresOn, today)
  if (left < 0) return 'expired'
  if (left === 0) return 'today'
  return left <= days ? 'soon' : 'ok'
}

/** "Expired 2 days ago", "Expires today", "Expires tomorrow", "Expires in 5 days", "Expires 2026-12-20". */
export function expiryLabel(expiresOn: string | null, today: string, days: number = EXPIRING_SOON_DAYS): string {
  if (!expiresOn) return ''
  const left = daysUntil(expiresOn, today)
  if (left < 0) return left === -1 ? 'Expired yesterday' : `Expired ${-left} days ago`
  if (left === 0) return 'Expires today'
  if (left === 1) return 'Expires tomorrow'
  return left <= days ? `Expires in ${left} days` : `Expires ${expiresOn}`
}

/**
 * Items that expire on or before today + days, expired ones included, soonest
 * first then by name. Same rule as pantry.expiringSoon in the repo (which the
 * integration test checks), computed from the list the screen already holds.
 */
export function expiringItems(
  items: readonly PantryItemRecord[],
  today: string,
  days: number = EXPIRING_SOON_DAYS
): PantryItemRecord[] {
  const last = addDaysKey(today, days)
  return items
    .filter((i) => i.expires_on !== null && i.expires_on <= last)
    .sort(
      (a, b) =>
        (a.expires_on as string).localeCompare(b.expires_on as string) ||
        collator.compare(a.name, b.name) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    )
}

// --- Search, filter and grouping ----------------------------------------------------

export interface PantryFilter {
  search?: string
  staplesOnly?: boolean
}

const byName = (a: PantryItemRecord, b: PantryItemRecord) =>
  collator.compare(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** Items matching the search text (name or category, case-insensitive) and the staples switch. */
export function filterPantry(items: readonly PantryItemRecord[], filter: PantryFilter = {}): PantryItemRecord[] {
  const q = (filter.search ?? '').trim().toLowerCase()
  return items.filter((i) => {
    if (filter.staplesOnly && !i.is_staple) return false
    if (!q) return true
    return i.name.toLowerCase().includes(q) || (i.category ?? '').toLowerCase().includes(q)
  })
}

export interface PantryGroup {
  title: string
  items: PantryItemRecord[]
}

/**
 * Items grouped by category: groups alphabetical (case-insensitive; 'Produce'
 * and 'produce' are one group, the first spelling seen wins), the uncategorized
 * group last, items by name inside each group.
 */
export function groupByCategory(items: readonly PantryItemRecord[]): PantryGroup[] {
  const groups = new Map<string, PantryGroup>()
  const loose: PantryItemRecord[] = []
  for (const item of [...items].sort(byName)) {
    const category = (item.category ?? '').trim().replace(/\s+/g, ' ')
    if (!category) {
      loose.push(item)
      continue
    }
    const key = category.toLowerCase()
    const group = groups.get(key)
    if (group) group.items.push(item)
    else groups.set(key, { title: category, items: [item] })
  }
  const out = [...groups.values()].sort((a, b) => collator.compare(a.title, b.title))
  if (loose.length > 0) out.push({ title: UNCATEGORIZED, items: loose })
  return out
}

/** The categories already in use, for the category chips. */
export function usedCategories(items: readonly PantryItemRecord[]): string[] {
  return groupByCategory(items)
    .map((g) => g.title)
    .filter((t) => t !== UNCATEGORIZED)
}

// --- Amount text ----------------------------------------------------------------------

/** "2 lb", "1 1/2 cups", "12", "a pinch", or '' when the item has no amount. */
export function formatStoredAmount(quantity: string | null, unit: string | null): string {
  const q = quantity?.trim() ?? ''
  const u = unit?.trim() ?? ''
  if (q === '') return u
  const n = parseQuantityText(q)
  if (n === null) return u ? `${q} ${u}` : q
  const canonical = u ? canonicalUnit(u) : null
  if (u && canonical === null) return `${formatQuantity(n, null)} ${u}`
  return formatQuantity(n, canonical)
}

/** "2 lb" and so on for one item, or '' for an item without an amount. */
export const itemAmount = (item: Pick<PantryItemRecord, 'quantity' | 'unit'>): string =>
  formatStoredAmount(item.quantity, item.unit)

// --- Add line --------------------------------------------------------------------------

export interface AddLineOptions {
  /** Optional expiry as typed ('YYYY-MM-DD'); blank is no expiry. */
  expires_on?: string
  /** Optional category as typed; blank is none. */
  category?: string
  /** The household's today; when given, an expiry outside expiryRange(today) is refused. */
  today?: string
}

export type AddLinePlan =
  | {
      ok: true
      /** The upsert to run (without household_id), always mode 'add'. */
      input: Omit<PantryUpsertInput, 'household_id'> & { mode: 'add' }
      /** What was typed, as an amount: "2 lb" ('' when the line had none). */
      amount: string
    }
  | { ok: false; error: string }

/**
 * Turn one free-text line ("2 lb chicken thighs") into an upsert in mode 'add'.
 * The amount, unit and name come from parseIngredientLine; the line's note
 * (prep words and the like) is dropped, since a pantry holds products. A line
 * with no amount adds the item without changing an existing amount.
 */
export function planAddLine(line: string, options: AddLineOptions = {}): AddLinePlan {
  if (line.trim() === '') return { ok: false, error: 'Type an item first, for example "2 lb chicken thighs".' }
  const parsed = parseIngredientLine(line)
  const name = parsed.item.trim()
  if (name === '' || pantryNameKey(name) === '') {
    return { ok: false, error: 'No item name found. Try "2 lb chicken thighs" or just "eggs".' }
  }
  if (name.length > MAX_PANTRY_NAME) return { ok: false, error: `Keep the name to ${MAX_PANTRY_NAME} characters or fewer.` }

  const expires = (options.expires_on ?? '').trim()
  if (expires !== '' && !isDateKey(expires)) {
    return { ok: false, error: 'Use the date format YYYY-MM-DD, for example 2026-12-20.' }
  }
  const rangeError = options.today ? expiryProblem(expires, options.today) : null
  if (rangeError) return { ok: false, error: rangeError }
  const category = (options.category ?? '').trim().replace(/\s+/g, ' ')
  if (category.length > MAX_PANTRY_CATEGORY) {
    return { ok: false, error: `Keep the category to ${MAX_PANTRY_CATEGORY} characters or fewer.` }
  }

  const hasAmount = parsed.quantity !== null && Number.isFinite(parsed.quantity) && parsed.quantity > 0
  const input: Omit<PantryUpsertInput, 'household_id'> & { mode: 'add' } = { name, mode: 'add' }
  if (hasAmount) {
    input.quantity = formatQuantityText(parsed.quantity as number)
    if (parsed.unit) input.unit = parsed.unit
  }
  if (expires !== '') input.expires_on = expires
  if (category !== '') input.category = category
  return { ok: true, input, amount: hasAmount ? formatQuantity(parsed.quantity, parsed.unit) : '' }
}

/**
 * True when the add REPLACED the old amount instead of summing: the item had a
 * real amount, and the stored amount is exactly what the line said. Amounts
 * that cannot be added (cups and pounds, free text) are replaced by the repo.
 */
function replacedAmount(
  plan: Extract<AddLinePlan, { ok: true }>,
  before: PantryItemRecord,
  after: PantryItemRecord
): boolean {
  const had = before.quantity?.trim() ?? ''
  if (plan.input.quantity === undefined || had === '' || parseQuantityText(had) === 0) return false
  return after.quantity === plan.input.quantity && (after.unit ?? null) === (plan.input.unit ?? null)
}

/**
 * The message after an add. `before` is the item as it was (undefined when the
 * line made a new one), `after` the stored row the upsert returned.
 *
 *   new item:      "Added chicken thighs (2 lb)"
 *   existing item: "Added 2 lb to chicken thighs (now 3 lb)"
 *   replaced:      "flour is now 1 lb (was 2 cups)"   (the amounts could not be added)
 *   no amount:     "chicken thighs is already in your pantry"
 */
export function addConfirmation(
  plan: Extract<AddLinePlan, { ok: true }>,
  before: PantryItemRecord | undefined,
  after: PantryItemRecord
): string {
  const now = itemAmount(after)
  if (!before) return now ? `Added ${after.name} (${now})` : `Added ${after.name}`
  if (!plan.amount) return `${after.name} is already in your pantry`
  if (replacedAmount(plan, before, after)) return `${after.name} is now ${now} (was ${itemAmount(before)})`
  return now ? `Added ${plan.amount} to ${after.name} (now ${now})` : `Added ${plan.amount} to ${after.name}`
}

/** The stored item an add line would land on (same name key), if any. */
export function findByName(items: readonly PantryItemRecord[], name: string): PantryItemRecord | undefined {
  const key = pantryNameKey(name)
  return key === '' ? undefined : items.find((i) => i.name_key === key)
}

// --- Editing -------------------------------------------------------------------------------

export interface EditDraft {
  name: string
  quantity: string
  unit: string
  category: string
  expires_on: string
  is_staple: boolean
}

export function draftFromItem(item: PantryItemRecord): EditDraft {
  return {
    name: item.name,
    quantity: item.quantity ?? '',
    unit: item.unit ?? '',
    category: item.category ?? '',
    expires_on: item.expires_on ?? '',
    is_staple: item.is_staple,
  }
}

const squash = (s: string) => s.trim().replace(/\s+/g, ' ')

/** True when the form holds something other than the stored item (so leaving would lose edits). */
export function isDraftDirty(item: PantryItemRecord, draft: EditDraft): boolean {
  const base = draftFromItem(item)
  return (
    squash(draft.name) !== squash(base.name) ||
    squash(draft.quantity) !== squash(base.quantity) ||
    squash(draft.unit) !== squash(base.unit) ||
    squash(draft.category) !== squash(base.category) ||
    draft.expires_on.trim() !== base.expires_on ||
    draft.is_staple !== base.is_staple
  )
}

/**
 * Whether leaving the editor route must ask first: it has unsaved edits and
 * the exit is not the deliberate one after a save or delete.
 */
export function shouldConfirmLeave(state: { dirty: boolean; leaving: boolean }): boolean {
  return state.dirty && !state.leaving
}

export type EditPlan =
  | {
      ok: true
      patch: PantryItemPatch
      renamed: boolean
      /** The other item the new name folds into (same name key), if any. */
      mergesWith: PantryItemRecord | null
    }
  | { ok: false; error: string }

const blankToNull = (s: string): string | null => {
  const t = s.trim().replace(/\s+/g, ' ')
  return t === '' ? null : t
}

/**
 * Validate an edit and build the patch for pantry.update ('set' semantics:
 * the amount is set exactly, a blank field clears it). `items` is the whole
 * pantry, used to detect a rename onto another item's name. `today` (the
 * household's) enables the expiry range check.
 */
export function planEdit(
  item: PantryItemRecord,
  draft: EditDraft,
  items: readonly PantryItemRecord[],
  today?: string
): EditPlan {
  const name = draft.name.trim().replace(/\s+/g, ' ')
  if (name === '' || pantryNameKey(name) === '') return { ok: false, error: 'The item needs a name.' }
  if (name.length > MAX_PANTRY_NAME) return { ok: false, error: `Keep the name to ${MAX_PANTRY_NAME} characters or fewer.` }

  const quantity = blankToNull(draft.quantity)
  if (quantity !== null) {
    if (quantity.length > MAX_PANTRY_QUANTITY_TEXT) return { ok: false, error: 'That amount is too long.' }
    if (looksNumeric(quantity) && parseQuantityText(quantity) === null) {
      return { ok: false, error: 'Use a number such as 2, 1/2 or 1 1/2, or words such as "a pinch".' }
    }
  }
  const unit = blankToNull(draft.unit)
  if (unit !== null && unit.length > MAX_PANTRY_UNIT) return { ok: false, error: 'That unit is too long.' }
  const category = blankToNull(draft.category)
  if (category !== null && category.length > MAX_PANTRY_CATEGORY) {
    return { ok: false, error: `Keep the category to ${MAX_PANTRY_CATEGORY} characters or fewer.` }
  }
  const expires = draft.expires_on.trim()
  if (expires !== '' && !isDateKey(expires)) {
    return { ok: false, error: 'Use the date format YYYY-MM-DD, for example 2026-12-20.' }
  }
  // An expiry the item already has is never refused (it may be old); a new one must be in range.
  if (today && expires !== (item.expires_on ?? '')) {
    const rangeError = expiryProblem(expires, today)
    if (rangeError) return { ok: false, error: rangeError }
  }

  const renamed = name !== item.name
  const key = pantryNameKey(name)
  const mergesWith = renamed && key !== item.name_key ? (items.find((i) => i.id !== item.id && i.name_key === key) ?? null) : null

  // Only what the user changed is sent. A rename onto another item folds the two
  // and then applies every stated value on top (see PantryRepo.update), so a
  // value sent unchanged would overwrite the other item's own category, expiry,
  // amount or staple flag with this form's stale copy.
  const patch: PantryItemPatch = {}
  if (renamed) patch.name = name
  if (quantity !== (item.quantity ?? null) || unit !== (item.unit ?? null)) {
    // An amount and its unit are one value: they travel together.
    patch.quantity = quantity
    patch.unit = unit
  }
  if (category !== (item.category ?? null)) patch.category = category
  const expiresOn = expires === '' ? null : expires
  if (expiresOn !== item.expires_on) patch.expires_on = expiresOn
  if (draft.is_staple !== item.is_staple) patch.is_staple = draft.is_staple
  return { ok: true, patch, renamed, mergesWith }
}

/** Message after a saved edit. `saved` is the row update() returned (the survivor after a fold). */
export function editConfirmation(plan: Extract<EditPlan, { ok: true }>, saved: PantryItemRecord): string {
  if (plan.mergesWith) return `Merged into ${saved.name}`
  if (plan.renamed) return `Renamed to ${saved.name}`
  return `Saved ${saved.name}`
}

/** The confirmation text for deleting an item. */
export function deleteConfirmation(item: Pick<PantryItemRecord, 'name'>): { title: string; message: string } {
  return { title: 'Delete item', message: `Delete "${item.name}" from the pantry?` }
}

// --- Quick actions -----------------------------------------------------------------------

/**
 * The quantity after "+1": a number goes up by one (in its unit), no amount
 * becomes 1, and free text ("a pinch") has no sum, so null (the button is off).
 */
export function plusOneQuantity(item: Pick<PantryItemRecord, 'quantity'>): string | null {
  const q = item.quantity?.trim() ?? ''
  if (q === '') return '1'
  const n = parseQuantityText(q)
  if (n === null || n + 1 >= 1e9) return null
  return formatQuantityText(n + 1)
}

/**
 * "Used up" removes the item. The pantry is presence-only for planning (an
 * item that is listed covers a recipe, even at quantity 0), so zeroing the
 * amount would keep covering recipes with food that is gone.
 */
export function usedUpMessage(item: Pick<PantryItemRecord, 'name'>): string {
  return `${item.name} used up and removed`
}

/** The upsert (mode 'set') that puts a removed item back as it was, for Undo. */
export function restoreInput(item: PantryItemRecord): PantryUpsertInput {
  return {
    household_id: item.household_id,
    id: item.id,
    name: item.name,
    quantity: item.quantity,
    unit: item.unit,
    category: item.category,
    expires_on: item.expires_on,
    is_staple: item.is_staple,
    mode: 'set',
  }
}

/**
 * What Undo should write. When nothing with that name exists any more, the item
 * comes back exactly as it was (same id, mode 'set'). When the name was added
 * again in the meantime, restoring in 'set' mode would overwrite the new
 * row with the old values (5 lb back over a fresh 2 lb), so the old values are
 * ADDED to it instead: amounts sum when compatible, the earlier expiry wins,
 * and only what the removed item actually had is stated (a staple flag only
 * when it was on, so Undo never switches one off).
 */
export function restorePlan(item: PantryItemRecord, current: PantryItemRecord | undefined): PantryUpsertInput {
  if (!current) return restoreInput(item)
  const input: PantryUpsertInput = { household_id: item.household_id, name: current.name, mode: 'add' }
  if (item.quantity !== null && item.quantity.trim() !== '') {
    input.quantity = item.quantity
    if (item.unit !== null) input.unit = item.unit
  }
  if (item.category !== null) input.category = item.category
  if (item.expires_on !== null) input.expires_on = item.expires_on
  if (item.is_staple) input.is_staple = true
  return input
}
