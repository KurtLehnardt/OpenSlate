/**
 * Meal categories (meal planner depth P3, issue #307; design docs/specs/meal-planner-depth.md 5.2, 10.4, 10.7).
 *
 * A household can rename, colour and hide the four meal categories. The four
 * `meal_type` keys (breakfast, lunch, dinner, snack) stay the stable ids; nothing
 * in the database changes. The choice lives in households.settings.meal_plan.categories:
 *
 *   { "snack": { "name": "Dessert", "color": "raspberry" }, "breakfast": { "hidden": true } }
 *
 * A missing entry, name, colour or flag means the default name, the default
 * colour and shown. A colour is a swatch KEY, never a hex value: every theme draws
 * its own variant (theme tokens `mealSaffron` and friends).
 *
 * PURE: plain data in, plain data out. No React, no database, no clock. Every
 * place that names, colours or hides a category reads it through this file.
 */
import type { Palette } from '../../theme/colors'
import { MEAL_SLOTS, type MealSlot } from '../meal-event-time'

export type MealCategoryKey = MealSlot
export const MEAL_CATEGORY_KEYS: readonly MealCategoryKey[] = MEAL_SLOTS

export const SWATCH_KEYS = ['saffron', 'basil', 'raspberry', 'blueberry'] as const
export type SwatchKey = (typeof SWATCH_KEYS)[number]

export const DEFAULT_CATEGORY_NAMES: Readonly<Record<MealCategoryKey, string>> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
}

export const DEFAULT_CATEGORY_COLORS: Readonly<Record<MealCategoryKey, SwatchKey>> = {
  breakfast: 'saffron',
  lunch: 'basil',
  dinner: 'raspberry',
  snack: 'blueberry',
}

/** Names of the swatches, which read well aloud ("Saffron"). */
export const SWATCH_LABELS: Readonly<Record<SwatchKey, string>> = {
  saffron: 'Saffron',
  basil: 'Basil',
  raspberry: 'Raspberry',
  blueberry: 'Blueberry',
}

/** The theme tokens of a swatch: `color` for graphics only, `tint` for a fill behind `textPrimary`. */
export const SWATCH_TOKENS: Readonly<Record<SwatchKey, { color: keyof Palette; tint: keyof Palette }>> = {
  saffron: { color: 'mealSaffron', tint: 'mealSaffronTint' },
  basil: { color: 'mealBasil', tint: 'mealBasilTint' },
  raspberry: { color: 'mealRaspberry', tint: 'mealRaspberryTint' },
  blueberry: { color: 'mealBlueberry', tint: 'mealBlueberryTint' },
}

export const MAX_CATEGORY_NAME_LENGTH = 24

/** What a household saved for one category. `null`: the default (name, colour) or shown (hidden false). */
export interface CategoryOverride {
  name: string | null
  color: SwatchKey | null
  hidden: boolean
}
export type CategoryOverrides = Record<MealCategoryKey, CategoryOverride>

/** A change to some categories. Absent field: unchanged. `name: null` or '' and `color: null`: back to the default. */
export type CategoriesChange = Partial<Record<MealCategoryKey, { name?: string | null; color?: SwatchKey | null; hidden?: boolean }>>

/** A category as every screen needs it. */
export interface MealCategory {
  key: MealCategoryKey
  /** The name to show: the saved one, else the default. */
  name: string
  defaultName: string
  /** The saved name, or null when the default is in use. */
  customName: string | null
  color: SwatchKey
  hidden: boolean
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isSwatch = (v: unknown): v is SwatchKey => (SWATCH_KEYS as readonly unknown[]).includes(v)
const isKey = (v: unknown): v is MealCategoryKey => (MEAL_CATEGORY_KEYS as readonly unknown[]).includes(v)
const nameKey = (name: string) => name.toLowerCase()

export function defaultOverrides(): CategoryOverrides {
  const out = {} as CategoryOverrides
  for (const key of MEAL_CATEGORY_KEYS) out[key] = { name: null, color: null, hidden: false }
  return out
}

/** A name as it would be saved: trimmed, inner whitespace collapsed. '' when it is not text. */
const cleanName = (v: unknown): string => (typeof v === 'string' ? v.replace(/\p{Cf}/gu, '').trim().replace(/\s+/g, ' ') : '')

/** A name must show something: at least one letter, number or symbol (never only invisible characters). */
const VISIBLE = /[\p{L}\p{N}\p{S}]/u
const isVisibleName = (name: string): boolean => VISIBLE.test(name)

/**
 * The overrides in a stored `meal_plan.categories` value. LENIENT: each field is read on its own, a bad one is the
 * default (an older or hand-edited value never breaks the planner), and a name that repeats an earlier category's
 * shown name (ignoring case) is dropped so the four shown names stay distinct.
 */
export function readCategoryOverrides(raw: unknown): CategoryOverrides {
  const out = defaultOverrides()
  if (!isObject(raw)) return out
  for (const key of MEAL_CATEGORY_KEYS) {
    const entry = raw[key]
    if (!isObject(entry)) continue
    const name = cleanName(entry.name)
    if (name !== '' && name.length <= MAX_CATEGORY_NAME_LENGTH && isVisibleName(name)) out[key].name = name
    if (isSwatch(entry.color)) out[key].color = entry.color
    if (entry.hidden === true) out[key].hidden = true
  }
  // Distinct shown names: a saved name that another category already shows (its own saved name, if earlier, or its
  // default) goes back to the default.
  // Putting one name back to its default can clash with another, so repeat until nothing changes (each pass clears
  // at least one saved name, so four passes at most).
  const shownName = (k: MealCategoryKey) => nameKey(out[k].name ?? DEFAULT_CATEGORY_NAMES[k])
  for (let pass = 0; pass < MEAL_CATEGORY_KEYS.length; pass++) {
    let changed = false
    MEAL_CATEGORY_KEYS.forEach((key, i) => {
      if (out[key].name === null) return
      const clash = MEAL_CATEGORY_KEYS.some((other, j) => other !== key && shownName(other) === shownName(key) && (out[other].name === null || j < i))
      if (clash) {
        out[key].name = null
        changed = true
      }
    })
    if (!changed) break
  }
  // Never all hidden (a hand-edited value): show them all, as if nothing were hidden.
  if (MEAL_CATEGORY_KEYS.every((k) => out[k].hidden)) for (const key of MEAL_CATEGORY_KEYS) out[key].hidden = false
  return out
}

/** The overrides of a households.settings value (or null before there is a household). */
export function categoryOverridesOf(settings: unknown): CategoryOverrides {
  if (!isObject(settings) || !isObject(settings.meal_plan)) return defaultOverrides()
  return readCategoryOverrides(settings.meal_plan.categories)
}

/** The four categories, in the fixed order, from overrides. */
export function categoriesFromOverrides(overrides: CategoryOverrides): MealCategory[] {
  return MEAL_CATEGORY_KEYS.map((key) => ({
    key,
    name: overrides[key].name ?? DEFAULT_CATEGORY_NAMES[key],
    defaultName: DEFAULT_CATEGORY_NAMES[key],
    customName: overrides[key].name,
    color: overrides[key].color ?? DEFAULT_CATEGORY_COLORS[key],
    hidden: overrides[key].hidden,
  }))
}

/** The four categories of a households.settings value, in the fixed order. */
export const categoriesOf = (settings: unknown): MealCategory[] => categoriesFromOverrides(categoryOverridesOf(settings))

/** The categories to show: breakfast, lunch, dinner, snack without the hidden ones. Never empty. */
export function shownCategories(categories: readonly MealCategory[]): MealCategory[] {
  const shown = categories.filter((c) => !c.hidden)
  return shown.length > 0 ? shown : [...categories]
}

export const isHidden = (categories: readonly MealCategory[], key: string): boolean => categories.some((c) => c.key === key && c.hidden)

/** The name of a category key; an unknown key reads "Meal". */
export function categoryName(categories: readonly MealCategory[], key: unknown): string {
  return categories.find((c) => c.key === key)?.name ?? 'Meal'
}

/** Names by key, for places that only need text. */
export function categoryNames(categories: readonly MealCategory[]): Record<MealCategoryKey, string> {
  return Object.fromEntries(categories.map((c) => [c.key, c.name])) as Record<MealCategoryKey, string>
}

/** The theme colour of a category: the swatch token resolved in `palette`. */
export function categoryColor(palette: Palette, category: Pick<MealCategory, 'color'>): string {
  return palette[SWATCH_TOKENS[category.color].color]
}

/** The theme tint of a category: a fill behind `textPrimary` only. */
export function categoryTint(palette: Palette, category: Pick<MealCategory, 'color'>): string {
  return palette[SWATCH_TOKENS[category.color].tint]
}

/**
 * The meals to plan, without hidden categories. When nothing is left (the saved `slots` hold only hidden
 * categories) planning falls back to the FIRST shown category, not to dinner. Order stays breakfast to snack.
 */
export function effectiveSlots<S extends MealCategoryKey>(slots: readonly S[], categories: readonly MealCategory[]): S[] {
  const shown = categories.filter((c) => !c.hidden)
  const kept = slots.filter((s) => shown.some((c) => c.key === s))
  if (kept.length > 0 || shown.length === 0) return kept.length > 0 ? kept : [...slots]
  return [shown[0].key as S]
}

// --- Writing (strict) ----------------------------------------------------------------------------------------

export type CategoriesCheck =
  | { ok: true; change: CategoriesChange; result: CategoryOverrides }
  | { ok: false; errors: string[] }

const FIELDS = ['name', 'color', 'hidden'] as const

/** `overrides` with a (valid) change applied, as it would read back after saving. */
export function applyCategoriesChange(overrides: CategoryOverrides, change: CategoriesChange): CategoryOverrides {
  const out = defaultOverrides()
  for (const key of MEAL_CATEGORY_KEYS) {
    const c = change[key]
    const base = overrides[key]
    out[key] = {
      name: c && 'name' in c ? (c.name == null || cleanName(c.name) === '' ? null : cleanName(c.name)) : base.name,
      color: c && 'color' in c ? (c.color ?? null) : base.color,
      hidden: c && 'hidden' in c && c.hidden !== undefined ? c.hidden : base.hidden,
    }
  }
  return out
}

/**
 * Check a change to the categories against what is saved. Strict: an unknown category or field, a colour that is not
 * one of the four swatch keys, a name that is not text, longer than 24 characters, or the same as another category's
 * (ignoring case, default names included), or hiding the last shown category, is an error, and nothing is written.
 * Names are trimmed; an empty name restores the default. Returns the normalized change and the result.
 */
export function validateCategoriesChange(current: CategoryOverrides, input: unknown): CategoriesCheck {
  if (!isObject(input)) return { ok: false, errors: ['categories must be an object with an entry per meal'] }
  const errors: string[] = []
  const change: CategoriesChange = {}
  for (const [key, raw] of Object.entries(input)) {
    if (!isKey(key)) {
      errors.push(`categories: unknown meal "${key}"; use ${MEAL_CATEGORY_KEYS.join(', ')}`)
      continue
    }
    if (!isObject(raw)) {
      errors.push(`categories.${key}: must be an object`)
      continue
    }
    const entry: NonNullable<CategoriesChange[MealCategoryKey]> = {}
    for (const field of Object.keys(raw)) {
      if (!(FIELDS as readonly string[]).includes(field)) errors.push(`categories.${key}: unknown setting "${field}"`)
    }
    if (raw.name !== undefined) {
      if (raw.name === null) entry.name = null
      else if (typeof raw.name !== 'string') errors.push(`categories.${key}.name: must be text`)
      else {
        const name = cleanName(raw.name)
        if (name.length > MAX_CATEGORY_NAME_LENGTH) errors.push(`categories.${key}.name: at most ${MAX_CATEGORY_NAME_LENGTH} characters`)
        else if (raw.name.trim() !== '' && !isVisibleName(name)) errors.push(`categories.${key}.name: needs at least one letter or number`)
        // The default name typed out stores nothing.
        else entry.name = name === '' || name === DEFAULT_CATEGORY_NAMES[key] ? null : name
      }
    }
    if (raw.color !== undefined) {
      if (raw.color === null || isSwatch(raw.color)) entry.color = raw.color
      else errors.push(`categories.${key}.color: use ${SWATCH_KEYS.join(', ')}; got ${JSON.stringify(raw.color)}`)
    }
    if (raw.hidden !== undefined) {
      if (typeof raw.hidden === 'boolean') entry.hidden = raw.hidden
      else errors.push(`categories.${key}.hidden: must be true or false`)
    }
    change[key] = entry
  }
  if (errors.length > 0) return { ok: false, errors }

  const result = applyCategoriesChange(current, change)
  const seen = new Map<string, MealCategoryKey>()
  for (const key of MEAL_CATEGORY_KEYS) {
    const shown = result[key].name ?? DEFAULT_CATEGORY_NAMES[key]
    const clash = seen.get(nameKey(shown))
    if (clash) errors.push(`categories.${key}.name: "${shown}" is already used by ${categoryNameOf(result, clash)}`)
    else seen.set(nameKey(shown), key)
  }
  if (MEAL_CATEGORY_KEYS.every((k) => result[k].hidden)) errors.push('categories: at least one meal must stay shown')
  return errors.length > 0 ? { ok: false, errors } : { ok: true, change, result }
}

const categoryNameOf = (o: CategoryOverrides, key: MealCategoryKey) => o[key].name ?? DEFAULT_CATEGORY_NAMES[key]

/**
 * The `meal_plan.categories` patch to merge with json_patch (RFC 7396) for a validated change: a field set back to
 * its default is `null`, which removes it, so storage never keeps a default.
 */
export function toStoredCategories(change: CategoriesChange): Record<string, Record<string, string | boolean | null>> {
  const out: Record<string, Record<string, string | boolean | null>> = {}
  for (const key of MEAL_CATEGORY_KEYS) {
    const c = change[key]
    if (!c) continue
    const entry: Record<string, string | boolean | null> = {}
    if ('name' in c) entry.name = c.name ?? null
    if ('color' in c) entry.color = c.color ?? null
    if ('hidden' in c && c.hidden !== undefined) entry.hidden = c.hidden ? true : null
    out[key] = entry
  }
  return out
}

/** The change that restores every name and colour (hidden flags stay), for "Reset". */
export function resetNamesAndColors(): CategoriesChange {
  const change: CategoriesChange = {}
  for (const key of MEAL_CATEGORY_KEYS) change[key] = { name: null, color: null }
  return change
}

/** Whether Reset would change anything. */
export const hasCustomNamesOrColors = (o: CategoryOverrides): boolean => MEAL_CATEGORY_KEYS.some((k) => o[k].name !== null || o[k].color !== null)

// --- Words ------------------------------------------------------------------------------------------------------

/** The sentence before hiding a category that has meals from today on (design 10.4). */
export function hideConfirmMessage(name: string, count: number): string {
  const noun = count === 1 ? 'planned meal' : 'planned meals'
  const they = count === 1 ? 'It stays' : 'They stay'
  const comeBack = count === 1 ? 'comes back' : 'come back'
  const are = count === 1 ? 'it is' : 'they are'
  return `${name} has ${count} ${noun} from today on. ${they} saved and ${comeBack} when you show ${name} again. Until then ${are} not shown on the meal planner and not added to the shopping list.`
}

/** A validation message for a person: `categories.snack.name: "x" is already used by Dinner` loses its key path. */
export function humanCategoryError(message: string): string {
  const text = message.replace(/^categories(\.\w+)*: /, '')
  return text.charAt(0).toUpperCase() + text.slice(1)
}
