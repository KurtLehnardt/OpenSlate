/**
 * Meal preferences (issue #173): the household's dietary restrictions, preferred
 * cuisines, family size and budget level, the same four things the web app's
 * Meal Preferences card holds.
 *
 * PURE: plain data in, plain data out. No React, no database, no clock.
 *
 * Where it lives: households.settings.meal_preferences, a JSON object inside the
 * household row (no schema change), so it syncs with the household and goes into
 * a backup with it. Keys are snake_case in storage and camelCase here:
 *
 *   dietary_restrictions  known restrictions, e.g. ['vegetarian', 'gluten-free']
 *   cuisines              preferred cuisines as tags, e.g. ['italian', 'middle-eastern']
 *   family_size           whole number 1 to 20, or absent: "not set, use the member count"
 *   budget                'budget' | 'moderate' | 'premium'
 *
 * Reading is LENIENT (getMealPreferences): every missing or malformed field, one
 * at a time, is ignored and its default is used, so a household restored from a
 * backup, edited by hand, written by an older or newer build, or written by the
 * web app can never crash a screen or the planner. An unknown restriction is
 * dropped. When the new object has no valid value for a field, the web app's flat
 * keys (meal_dietary_restrictions, meal_cuisine_preferences, meal_family_size,
 * meal_budget) are read as a fallback. They are never written.
 * Writing is STRICT (validateMealPreferencesPatch): an unknown key or restriction,
 * a family size outside 1 to 20 or a wrong type is refused with a message, and
 * nothing is written. Writes go through households.patchSettings (json_patch,
 * RFC 7396), so saving one field never touches the others.
 *
 * What uses them:
 *   dietary restrictions  HARD filters in the planner (constraints.dietaryRestrictions)
 *   cuisines              a soft score bonus in the planner (PlanInput.preferredCuisines)
 *   family size           the planner's and the grocery list's householdSize
 *                         (planningHouseholdSize). Quantities only change for a recipe that
 *                         carries servings. Recipes stored on the device have no servings
 *                         column today, so for now it has no effect on quantities.
 *   budget                stored and exposed for the AI recipe work (#86). The planner has no
 *                         prices, so it does not use it.
 *
 * Restrictions that affect allergies are a convenience filter, not a guarantee. See
 * ALLERGY_DISCLAIMER in lib/meal-plan/settings.ts.
 */
import { DIETARY_RESTRICTIONS, isDietaryRestriction, normalizeTag, type DietaryRestriction } from '@skylite/shared'
import type { HouseholdSettingsPatch } from './db/repos/types'
import { logWarn } from './logger'

export const BUDGET_LEVELS = ['budget', 'moderate', 'premium'] as const
export type BudgetLevel = (typeof BUDGET_LEVELS)[number]

export interface MealPreferences {
  /** Known restrictions only, in DIETARY_RESTRICTIONS order, no duplicates. */
  dietaryRestrictions: DietaryRestriction[]
  /** Normalized tags ('middle-eastern'), in the order they were added. */
  cuisines: string[]
  /** 1 to 20, or null when never set: the planner then uses the number of household members. */
  familySize: number | null
  budget: BudgetLevel
}

/** A change to some preferences. Absent keys are left as stored; `familySize: null` clears the choice. */
export type MealPreferencesPatch = Partial<MealPreferences>

export const MIN_FAMILY_SIZE = 1
export const MAX_FAMILY_SIZE = 20
export const MAX_CUISINES = 30
/** Longest cuisine name. */
export const MAX_CUISINE_LENGTH = 40

export const DEFAULT_MEAL_PREFERENCES: Readonly<MealPreferences> = Object.freeze({
  dietaryRestrictions: [],
  cuisines: [],
  familySize: null,
  budget: 'moderate',
})

/** Chips offered for restrictions: the web list, in the web order. */
export const DIETARY_CHOICES: ReadonlyArray<{ value: DietaryRestriction; label: string }> = [
  { value: 'vegetarian', label: 'Vegetarian' },
  { value: 'vegan', label: 'Vegan' },
  { value: 'gluten-free', label: 'Gluten-free' },
  { value: 'dairy-free', label: 'Dairy-free' },
  { value: 'nut-free', label: 'Nut-free' },
  { value: 'kosher', label: 'Kosher' },
  { value: 'halal', label: 'Halal' },
  { value: 'low-carb', label: 'Low-carb' },
  { value: 'keto', label: 'Keto' },
  { value: 'paleo', label: 'Paleo' },
]

/** Chips offered for cuisines: the web list. Others can be added by typing. */
export const CUISINE_CHOICES: readonly string[] = [
  'Italian',
  'Mexican',
  'Asian',
  'American',
  'Mediterranean',
  'Indian',
  'Thai',
  'Japanese',
  'French',
  'Middle Eastern',
]

/** The line under the dietary restriction chips. Best effort, and it says so. */
export const RESTRICTIONS_HINT =
  'Best effort only. Recipes are left out when their title or ingredients show the problem. Always check labels. Low-carb and paleo can only be told from a recipe\'s tags, and kosher, halal and keto need the tag too.'

/** Display name of a stored cuisine tag: 'middle-eastern' -> 'Middle Eastern'. */
export const cuisineLabel = (tag: string): string =>
  tag
    .split('-')
    .filter((w) => w !== '')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')

/** The stored restriction for a chip label ('Gluten-free' -> 'gluten-free'), or undefined for a label that is not a restriction. */
export function restrictionOfLabel(label: string): DietaryRestriction | undefined {
  const name = normalizeTag(label)
  return isDietaryRestriction(name) ? name : undefined
}

export const BUDGET_LABELS: Readonly<Record<BudgetLevel, string>> = { budget: 'Budget', moderate: 'Moderate', premium: 'Premium' }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isBudget = (v: unknown): v is BudgetLevel => (BUDGET_LEVELS as readonly unknown[]).includes(v)
const isFamilySize = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= MIN_FAMILY_SIZE && v <= MAX_FAMILY_SIZE

// --- Field rules (strict path) -------------------------------------------------------------------------------

type Rule<T> = (value: unknown) => { ok: true; value: T } | { ok: false; error: string }
const ok = <T>(value: T) => ({ ok: true as const, value })
const bad = (error: string) => ({ ok: false as const, error })

const restrictionsRule: Rule<DietaryRestriction[]> = (v) => {
  if (!Array.isArray(v)) return bad('must be a list')
  const found = new Set<DietaryRestriction>()
  for (const raw of v) {
    const name = normalizeTag(raw)
    if (!isDietaryRestriction(name)) return bad(`unknown restriction ${JSON.stringify(raw)}; use ${DIETARY_RESTRICTIONS.join(', ')}`)
    found.add(name)
  }
  return ok(DIETARY_RESTRICTIONS.filter((r) => found.has(r)))
}

const cuisinesRule: Rule<string[]> = (v) => {
  if (!Array.isArray(v)) return bad('must be a list')
  if (v.length > MAX_CUISINES) return bad(`can hold at most ${MAX_CUISINES} cuisines`)
  const out: string[] = []
  for (const raw of v) {
    const name = normalizeTag(raw)
    if (name === '') return bad('cannot hold an empty or non-text entry')
    if (name.length > MAX_CUISINE_LENGTH) return bad(`"${name.slice(0, 20)}..." is longer than ${MAX_CUISINE_LENGTH} characters`)
    if (!out.includes(name)) out.push(name)
  }
  return ok(out)
}

const familySizeRule: Rule<number | null> = (v) =>
  v === null || isFamilySize(v) ? ok(v) : bad(`must be a whole number from ${MIN_FAMILY_SIZE} to ${MAX_FAMILY_SIZE}, or null; got ${JSON.stringify(v)}`)

const budgetRule: Rule<BudgetLevel> = (v) => (isBudget(v) ? ok(v) : bad(`must be ${BUDGET_LEVELS.join(', ')}; got ${JSON.stringify(v)}`))

// --- Reading (lenient) ---------------------------------------------------------------------------------------

const warned = new Set<string>()
/** Warn once per kind of problem, not on every render. */
function warnOnce(key: string, message: string): void {
  if (warned.has(key)) return
  warned.add(key)
  logWarn('meal-prefs', message)
}

/**
 * Keep the entries of a list that pass; one bad entry does not throw the rest away.
 * Fails closed: a restriction stored as bare text ("nut-free") is read as a one entry
 * list, with a warning, never dropped. Any other non-list value asks for nothing, with a warning.
 */
function lenientRestrictions(raw: unknown): DietaryRestriction[] | null {
  if (raw === undefined || raw === null) return null
  let list: unknown[]
  if (Array.isArray(raw)) list = raw
  else if (typeof raw === 'string') {
    warnOnce('restrictions-text', 'Stored dietary restrictions are text, not a list; read as one restriction.')
    list = [raw]
  } else {
    warnOnce('restrictions-bad', 'Stored dietary restrictions are not a list; ignored.')
    return null
  }
  const found = new Set<DietaryRestriction>()
  for (const entry of list) {
    const name = normalizeTag(entry)
    if (isDietaryRestriction(name)) found.add(name)
  }
  // Text that names no known restriction (an empty list is different: the user cleared it) says nothing, so the web key gets its turn.
  if (found.size === 0 && list.length > 0) return null
  return DIETARY_RESTRICTIONS.filter((r) => found.has(r))
}

function lenientCuisines(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null
  const out: string[] = []
  for (const entry of raw) {
    const name = normalizeTag(entry)
    if (name === '' || name.length > MAX_CUISINE_LENGTH || out.includes(name)) continue
    out.push(name)
    if (out.length >= MAX_CUISINES) break
  }
  return out
}

/**
 * The typed getter: the preferences in effect for a households.settings value (or
 * null/undefined before there is a household). Every missing or malformed field
 * is its default, independently of the others. Never throws, never returns a
 * restriction the planner does not know. The AI recipe work (#86) reads this too.
 */
export function getMealPreferences(settings: unknown): MealPreferences {
  const root = isObject(settings) ? settings : {}
  const stored = isObject(root.meal_preferences) ? root.meal_preferences : {}
  const d = DEFAULT_MEAL_PREFERENCES

  // A list that is present and valid wins, even when empty (the user cleared it); otherwise the web app's flat key.
  const dietary = lenientRestrictions(stored.dietary_restrictions) ?? lenientRestrictions(root.meal_dietary_restrictions)
  const cuisines = lenientCuisines(stored.cuisines) ?? lenientCuisines(root.meal_cuisine_preferences)
  const size = isFamilySize(stored.family_size) ? stored.family_size : isFamilySize(root.meal_family_size) ? root.meal_family_size : d.familySize
  const budget = isBudget(stored.budget) ? stored.budget : isBudget(root.meal_budget) ? root.meal_budget : d.budget

  return { dietaryRestrictions: dietary ?? [], cuisines: cuisines ?? [], familySize: size, budget }
}

// --- Writing (strict) ----------------------------------------------------------------------------------------

export type MealPreferencesValidation = { ok: true; patch: MealPreferencesPatch } | { ok: false; errors: string[] }

const PATCH_KEYS = ['dietaryRestrictions', 'cuisines', 'familySize', 'budget'] as const

/**
 * Check a change before it is stored. Strict: an unknown key or restriction, a
 * family size outside 1 to 20, an unknown budget or the wrong type is an error,
 * and the whole change is refused. Cuisines are normalized (tag form, duplicates
 * removed) and restrictions put in list order; the patch holds the normalized values.
 */
export function validateMealPreferencesPatch(input: unknown): MealPreferencesValidation {
  if (!isObject(input)) return { ok: false, errors: ['preferences must be an object'] }
  const errors: string[] = []
  const patch: Record<string, unknown> = {}
  for (const key of Object.keys(input)) {
    if (!(PATCH_KEYS as readonly string[]).includes(key)) errors.push(`unknown preference "${key}"`)
  }
  const take = (key: (typeof PATCH_KEYS)[number], rule: Rule<unknown>) => {
    if (!(key in input) || input[key] === undefined) return
    const r = rule(input[key])
    if (r.ok) patch[key] = r.value
    else errors.push(`${key}: ${r.error}`)
  }
  take('dietaryRestrictions', restrictionsRule)
  take('cuisines', cuisinesRule)
  take('familySize', familySizeRule)
  take('budget', budgetRule)
  return errors.length > 0 ? { ok: false, errors } : { ok: true, patch: patch as MealPreferencesPatch }
}

/** The households.settings patch for a validated change: { meal_preferences: {...} }, merged with json_patch. `familySize: null` removes the key. */
export function toStoredPatch(patch: MealPreferencesPatch): HouseholdSettingsPatch {
  const prefs: Record<string, unknown> = {}
  if (patch.dietaryRestrictions !== undefined) prefs.dietary_restrictions = patch.dietaryRestrictions
  if (patch.cuisines !== undefined) prefs.cuisines = patch.cuisines
  if (patch.familySize !== undefined) prefs.family_size = patch.familySize
  if (patch.budget !== undefined) prefs.budget = patch.budget
  return { meal_preferences: prefs as HouseholdSettingsPatch }
}

export class MealPreferencesError extends Error {
  readonly errors: string[]
  constructor(errors: string[]) {
    super(`Meal preferences not saved: ${errors.join('; ')}`)
    this.name = 'MealPreferencesError'
    this.errors = errors
  }
}

/**
 * Validate a change and store it through the household repo (one json_patch
 * UPDATE: the sync trigger logs it, updated_at moves, the db bus emits
 * 'households'). Throws MealPreferencesError, writing nothing, when the change is
 * invalid. Resolves the preferences now in effect, or null when there is no
 * household or the change was empty.
 */
export async function saveMealPreferences(
  repo: { patchSettings(partial: HouseholdSettingsPatch): Promise<{ settings: unknown } | null> },
  change: unknown
): Promise<MealPreferences | null> {
  const checked = validateMealPreferencesPatch(change)
  if (!checked.ok) throw new MealPreferencesError(checked.errors)
  if (Object.keys(checked.patch).length === 0) return null
  const updated = await repo.patchSettings(toStoredPatch(checked.patch))
  return updated ? getMealPreferences(updated.settings) : null
}

/** Applying a patch to preferences, as the stored result would read back. */
export function applyMealPreferencesPatch(base: MealPreferences, patch: MealPreferencesPatch): MealPreferences {
  return { ...base, ...patch }
}

// --- Planning ------------------------------------------------------------------------------------------------

/** People to plan for: the saved family size, else the number of household members (at least 1). */
export function planningHouseholdSize(prefs: Pick<MealPreferences, 'familySize'>, memberCount: number): number {
  if (prefs.familySize !== null) return prefs.familySize
  return Math.max(1, Number.isFinite(memberCount) ? Math.floor(memberCount) : 1)
}

/** The two fields the planner reads, ready to spread into a PlanInput and its constraints. */
export function plannerPreferences(prefs: Pick<MealPreferences, 'dietaryRestrictions' | 'cuisines'>): {
  dietaryRestrictions: DietaryRestriction[]
  preferredCuisines: string[]
} {
  return { dietaryRestrictions: [...prefs.dietaryRestrictions], preferredCuisines: [...prefs.cuisines] }
}
