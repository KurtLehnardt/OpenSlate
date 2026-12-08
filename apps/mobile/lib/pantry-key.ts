/**
 * Pantry name keys and date keys.
 *
 * pantry_items.name_key is derived from the item's display name with
 * pantryNameKey(), never supplied by the user or trusted from a backup (the
 * backup importer recomputes it), and is unique per household
 * (UNIQUE (household_id, name_key)). Keys are for comparison, not display.
 *
 * pantryNameKey delegates to the shared STORAGE key (ingredientStorageKey in
 * @skylite/shared), which is conservative: two names share a key only when
 * they are the same product ("Spring onions" / "scallions"), never when a
 * word changes the product ("ground ginger" / "fresh ginger", "kosher salt" /
 * "sea salt"). Matching recipe lines against the pantry uses the separate
 * match key and the coverage rule in pantryCoversIngredient.
 *
 * The key is versioned by INGREDIENT_KEY_VERSION.storage: a change to the
 * algorithm bumps it and needs a migration that re-keys pantry_items.
 */
import { ingredientStorageKey } from '@skylite/shared'

/**
 * The pantry key of a name: diacritics removed, lowercase, apostrophes
 * dropped (except a possessive 's), any other punctuation treated as a space, whitespace collapsed,
 * each word singularised and true synonyms mapped to one name. '' when the
 * name has no letters or digits.
 *
 *   pantryNameKey('  Brown   EGGS ') === 'brown egg'
 *   pantryNameKey('Jalapeños') === pantryNameKey('jalapeno')
 *   pantryNameKey("Baker's chocolate") === "baker's chocolate"   (possessive kept)
 *   pantryNameKey('half-and-half') === 'half and half'
 *   pantryNameKey('Scallions') === 'green onion'
 */
export function pantryNameKey(name: string): string {
  return ingredientStorageKey(name)
}

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/** True for a real calendar date 'YYYY-MM-DD' (2027-02-29 and 2026-13-01 are not). */
export function isDateKey(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const m = DATE_KEY_RE.exec(value)
  if (!m) return false
  const [y, mo, d] = m.slice(1).map(Number)
  if (mo < 1 || mo > 12 || d < 1) return false
  // Days in month, computed in UTC so DST cannot interfere.
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate()
}

/** Throw a clear error naming `field` unless `value` is a real 'YYYY-MM-DD' date. */
export function assertDateKey(value: unknown, field = 'date'): asserts value is string {
  if (!isDateKey(value)) {
    throw new Error(`${field} must be a calendar date 'YYYY-MM-DD'; got ${JSON.stringify(value)}`)
  }
}
