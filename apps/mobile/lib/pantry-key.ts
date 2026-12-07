/**
 * Pantry name keys and date keys.
 *
 * pantry_items.name_key is derived from the item's display name with
 * pantryNameKey(), never supplied by the user or trusted from a backup, and
 * is unique per household (UNIQUE (household_id, name_key)). It only has to
 * make the singular and plural of the same thing collide ("Egg" / "eggs",
 * "Tomatoes" / "tomato", "Berry" / "berries"), so keys are not meant to be
 * shown. Kept deliberately small: the ingredient parser task extends it.
 */

/** Words ending in s that are not plurals (or whose singular also ends in s). */
const KEEP_S = /(?:ss|us|is|ous)$/

/** Singularise one lowercase word. Both forms of a pair must map to the same key. */
function singular(word: string): string {
  if (word.length <= 3) return word
  // berries -> berrie, berry -> berrie, cookies -> cookie: the -y and -ies
  // forms meet at -ie, so 'berry' and 'berries' share a key.
  if (word.endsWith('ies')) return word.slice(0, -1)
  if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ie`
  // tomatoes -> tomato, potatoes -> potato
  if (word.endsWith('oes')) return word.slice(0, -2)
  // boxes -> box, peaches -> peach, radishes -> radish, glasses -> glass
  if (/(?:x|z|ch|sh|ss)es$/.test(word)) return word.slice(0, -2)
  if (word.endsWith('s') && !KEEP_S.test(word)) return word.slice(0, -1)
  return word
}

/**
 * The pantry key of a name: diacritics removed, lowercase, apostrophes
 * dropped, any other punctuation treated as a space, whitespace collapsed,
 * and each word singularised. '' when the name has no letters or digits.
 *
 *   pantryNameKey('  Brown   EGGS ') === 'brown egg'
 *   pantryNameKey('Jalapeños') === pantryNameKey('jalapeno')
 *   pantryNameKey("Baker's chocolate") === 'baker chocolate'
 *   pantryNameKey('half-and-half') === 'half and half'
 */
export function pantryNameKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map(singular)
    .join(' ')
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
