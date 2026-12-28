/**
 * The family's food settings as the check of a generated recipe needs them. Pure.
 *
 * `resolveMealPlanSettings` and `getMealPreferences` pass over an entry they cannot read, which is
 * right for a screen and wrong here: an allergy that is passed over is an allergy nobody checks. So
 * the stored lists are handed on as they are, next to what the app makes of them, and
 * `checkGeneratedRecipe` rejects every recipe when one of them is damaged.
 */
import type { FoodConstraints } from '@skylite/shared'
import { resolveMealPlanSettings } from '../meal-plan/settings'
import { getMealPreferences } from '../meal-prefs'

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** What is stored, without blank entries, or [] when nothing is. A list that is no list stays what it is. */
function stored(part: unknown, key: string): readonly unknown[] {
  if (part === undefined || part === null) return []
  // The number is no name of a food, so the check refuses it.
  if (!isObject(part)) return [0]
  const list = part[key]
  if (list === undefined || list === null) return []
  return Array.isArray(list) ? list.filter((v) => typeof v !== 'string' || v.trim() !== '') : [0]
}

/** `settings` is households.settings. Null (a household without settings) means no rules. */
export function foodSettings(settings: unknown): FoodConstraints {
  const plan = resolveMealPlanSettings(settings)
  const root = settings === null || settings === undefined ? {} : settings
  const part = (key: string) => (isObject(root) ? root[key] : 0)
  const merged = (known: readonly string[], raw: readonly unknown[]) => [...new Set([...known, ...raw])] as string[]
  return {
    includeTags: merged(plan.diet, stored(part('meal_plan'), 'diet')),
    excludeIngredients: merged(plan.excludeIngredients, stored(part('meal_plan'), 'exclude_ingredients')),
    dietaryRestrictions: merged(getMealPreferences(settings).dietaryRestrictions, stored(part('meal_preferences'), 'dietary_restrictions')),
  }
}
