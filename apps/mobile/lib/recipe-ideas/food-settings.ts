/**
 * The family's food settings (households.settings), for the suggestions and for the check of a generated recipe. Pure.
 *
 * `resolveMealPlanSettings` and `getMealPreferences` pass over an entry they cannot read, which is right for a screen
 * and wrong here: an allergy that is passed over is an allergy nobody checks. So the stored lists are read a second
 * time. An entry the app does not know is handed on, and the engine says that it is not enforced. A list that is
 * damaged is reported in `damaged`: a screen says so, and `rulesForCheck` throws, so no generated recipe passes.
 */
import { isDietaryRestriction, normalizeTag, type FoodConstraints, type SuggestInput } from '@skylite/shared'
import { categoriesFromOverrides, categoryName, isHidden } from '../meal-plan/categories'
import { normalizeName, resolveMealPlanSettings } from '../meal-plan/settings'
import { getMealPreferences } from '../meal-prefs'

/** The meal the suggestions are for. */
export const IDEA_SLOT = 'dinner'

export interface FoodSettings {
  constraints: SuggestInput['constraints'] & Required<Pick<FoodConstraints, 'includeTags' | 'excludeTags' | 'excludeIngredients' | 'dietaryRestrictions'>> & { noRepeatDays: number }
  /** A stored list of diets, tags or foods cannot be read, or not all of it. What can be read is in `constraints`. */
  damaged: boolean
  cuisines: string[]
  staples: string[]
  /** The household's name for dinner. */
  dinnerName: string
  /** The dinner category is hidden: nothing is suggested. */
  hidden: boolean
  /** What decides which recipes the family may eat, as text. Two settings with the same text leave out the same recipes. */
  rulesKey: string
}

interface Stored {
  names: string[]
  damaged: boolean
}
const NOTHING: Stored = { names: [], damaged: false }
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The texts of a stored list. A single text is read as a list of one, and it is damaged all the same: the app never writes that. */
function stored(part: unknown, key: string): Stored {
  if (part === undefined || part === null) return NOTHING
  if (!isObject(part)) return { names: [], damaged: true }
  const value = part[key]
  if (value === undefined || value === null) return NOTHING
  if (!Array.isArray(value)) return { names: typeof value === 'string' ? [value] : [], damaged: true }
  const texts = value.filter((v): v is string => typeof v === 'string')
  return { names: texts.filter((v) => v.trim() !== ''), damaged: texts.length < value.length }
}

/** The diets, from the app's own list or from the older one of the web app, as `getMealPreferences` chooses between them. */
function storedDiets(root: Record<string, unknown>): Stored {
  const own = stored(root.meal_preferences, 'dietary_restrictions')
  const list = isObject(root.meal_preferences) ? root.meal_preferences.dietary_restrictions : undefined
  // An empty list is an answer: somebody took every diet away.
  if (Array.isArray(list) && (list.length === 0 || own.names.some((n) => isDietaryRestriction(normalizeTag(n))))) return own
  const older = stored(root, 'meal_dietary_restrictions')
  return { names: [...own.names, ...older.names], damaged: own.damaged || older.damaged }
}

/** `settings` is households.settings. Null (a household without settings) means no rules. */
export function foodSettings(settings: unknown): FoodSettings {
  const plan = resolveMealPlanSettings(settings)
  const preferences = getMealPreferences(settings)
  const root = isObject(settings) ? settings : {}
  let damaged = settings !== null && settings !== undefined && !isObject(settings)
  /** What the app makes of a list, and after it the stored entries that it passed over. */
  const all = (known: readonly string[], { names, damaged: bad }: Stored, spell: (v: string) => string): string[] => {
    damaged = damaged || bad
    const seen = new Set(known.map(spell))
    return [...known, ...names.filter((n) => !seen.has(spell(n)) && seen.add(spell(n)))]
  }
  const rules = {
    includeTags: all(plan.diet, stored(root.meal_plan, 'diet'), normalizeTag),
    excludeTags: all(plan.excludeTags, stored(root.meal_plan, 'exclude_tags'), normalizeTag),
    excludeIngredients: all(plan.excludeIngredients, stored(root.meal_plan, 'exclude_ingredients'), normalizeName),
    dietaryRestrictions: all(preferences.dietaryRestrictions, storedDiets(root), normalizeTag),
  }
  const categories = categoriesFromOverrides(plan.categories)
  return {
    constraints: { ...rules, noRepeatDays: plan.noRepeatDays },
    damaged,
    cuisines: preferences.cuisines,
    staples: plan.staples,
    dinnerName: categoryName(categories, IDEA_SLOT),
    hidden: isHidden(categories, IDEA_SLOT),
    rulesKey: JSON.stringify(rules),
  }
}

/** The rules for `checkGeneratedRecipe`. Throws when a list is damaged, because nobody knows then what the family leaves out. */
export function rulesForCheck(settings: unknown): FoodConstraints {
  const { constraints, damaged } = foodSettings(settings)
  if (damaged) throw new Error('The food settings cannot be read')
  const { includeTags, excludeTags, excludeIngredients, dietaryRestrictions } = constraints
  return { includeTags, excludeTags, excludeIngredients, dietaryRestrictions }
}
