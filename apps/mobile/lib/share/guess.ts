/**
 * Whether a shared text is a recipe or has events, without AI (docs/specs/share-extension.md, section 3.5). Pure. Only a
 * first guess: both import screens can hand the text to the other one (components/share/ImportSwitch.tsx).
 */
import { parseEvents } from '../event-import/parse'

const INGREDIENTS = /^[\W_]*ingredients?\b/im
/** "2 cups flour", "1/2 tsp salt". */
const AMOUNT = /^[^\w½⅓⅔¼¾]*(?:\d+\s*[½⅓⅔¼¾]?|[½⅓⅔¼¾])(?:[\d\s./-]*\d)?\s*(?:cups?|tbsp|tsp|tablespoons?|teaspoons?|oz|ounces?|lbs?|pounds?|g|grams?|kg|ml|l|cloves?|pinch|cans?|sticks?|slices?)\b/gim
const AMOUNTS = 2

export type ImportSide = 'recipe' | 'events'

/** In doubt a recipe, as before there was a choice. `today`: YYYY-MM-DD. */
export function guessSide(text: string, today: string): ImportSide {
  if (INGREDIENTS.test(text) || (text.match(AMOUNT)?.length ?? 0) >= AMOUNTS) return 'recipe'
  return parseEvents(text, today).candidates.length > 0 ? 'events' : 'recipe'
}
