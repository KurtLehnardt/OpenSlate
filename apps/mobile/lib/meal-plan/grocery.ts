/**
 * Grocery list helper for meal planning (P5, issue #78): which ingredients of
 * some planned meals still have to be bought, as list lines like "2 cups flour".
 *
 * PURE: plain data in, plain data out. It reads no database, no clock and no
 * settings, so it does not depend on the pantry repository (P4). The caller
 * (P6 apply.ts, P7 review sheet) loads the pantry, the target list and its
 * items, and writes the returned lines to list_items itself.
 *
 * missing = recipe ingredients
 *           - pantry          (presence only, see packages/shared meal-planner README)
 *           - staples
 *           - items already on the target list and not checked
 * then merged unit-aware (1 cup + 2 tbsp flour is "1 1/8 cups flour").
 *
 * It builds on @skylite/shared rather than repeating it. `shoppingSources` has
 * the same parsing, pantry coverage, expiry rule and servings scale as
 * `planMeals`, and `buildShoppingList` merges, rounds and words the lines, so
 * the list this returns for planned meals agrees with `MealPlan.shoppingList`
 * (planMeals itself stays the planner: it only drafts a list for its own
 * proposal, and knows nothing of staples or of a list that already has items).
 *
 * Lives in mobile, not shared: its only callers are the mobile apply and
 * review flows, and it needs the mobile list types (lib/list-types.ts).
 */
import {
  buildShoppingList,
  ingredientMatchKey,
  pantryCoversIngredient,
  shoppingSources,
  type CoverageLine,
  type ParseCache,
  type PlannerPantryItem,
  type PlannerRecipe,
} from '@skylite/shared'
import { isShoppingList, listTypeOf } from '../list-types'

export type GroceryPantryItem = PlannerPantryItem

/** A planned meal to buy for. */
export interface GroceryMeal {
  recipe: PlannerRecipe
  /** `YYYY-MM-DD`. A pantry item that expires before it does not count as on hand. Without it, nothing counts as expired. */
  date?: string | null
}

/** The target list: a lists row, or the parts of it that are read. */
export interface GroceryList {
  id?: string
  list_type?: string | null
}

/** An item already on the target list (a list_items row, or the parts that are read). */
export interface GroceryListItem {
  text: string
  checked: boolean
}

export interface GroceryInput {
  meals: readonly GroceryMeal[]
  /** What is on hand. Presence only: quantity and unit are never read. */
  pantry: readonly GroceryPantryItem[]
  /**
   * Names of staples the household always has (salt, oil, flour...), for
   * example the names of the pantry items flagged is_staple. A staple covers an
   * ingredient by the same rule as a pantry item, and never expires.
   */
  staples?: readonly string[]
  /** People to feed. Quantities are scaled by householdSize / servings for a recipe with servings. Unknown: as written. */
  householdSize?: number | null
  /** The list the lines will be added to. */
  list: GroceryList | null | undefined
  /** Every item on that list. Checked items (already bought) do not block a new line. */
  items: readonly GroceryListItem[]
  /** Keeps parsed lines between calls. See createParseCache in @skylite/shared. */
  parseCache?: ParseCache
}

export interface GroceryAddition {
  /** Match key of the ingredient ("egg", "diced tomato"). */
  key: string
  /** The list item text: "2 cups flour". */
  text: string
  /** Recipes that need it, sorted. */
  recipeIds: string[]
}

export interface GrocerySkip {
  key: string
  /** Ingredient name as written in the first recipe that needs it. */
  name: string
  reason: 'staple' | 'on_list'
}

export type GroceryErrorCode = 'list_missing' | 'list_not_shopping'

export interface GroceryError {
  code: GroceryErrorCode
  message: string
  /** The type of the list, for list_not_shopping. null when it is not a known type. */
  listType?: string | null
}

export type GroceryResult =
  | {
      ok: true
      /** Lines to add, in ingredient-key order. Never empty strings, never two with the same text. */
      additions: GroceryAddition[]
      /** `additions[].text`, for callers that only need the lines. */
      lines: string[]
      /** Ingredients left out because a staple or an unchecked list item covers them. Pantry-covered ones are not listed. */
      skipped: GrocerySkip[]
    }
  | { ok: false; error: GroceryError }

/**
 * The lines to add to a shopping list for `meals`. Returns a typed error, and
 * nothing to add, when the target list is missing or is not a shopping list
 * (a to-do or other list never receives groceries).
 *
 * Duplicates: an ingredient is left out when an UNCHECKED item of the list has
 * the same match key (`ingredientMatchKey`, so "Flour" matches "2 cups flour
 * sifted"). The existing item is not topped up: it already says "buy flour".
 * Because the lines this returns end up on the list, running it again with the
 * updated list adds nothing (P6 relies on that to stay idempotent). A checked
 * item means it was bought, so a new line is allowed.
 *
 * A key that cannot merge into one amount (1 cup rice and 1 package rice)
 * gives one line per amount, all with the same key.
 */
export function groceryAdditions(input: GroceryInput): GroceryResult {
  const { list } = input
  if (!list || typeof list !== 'object') {
    return { ok: false, error: { code: 'list_missing', message: 'There is no list to add groceries to.' } }
  }
  if (!isShoppingList(list)) {
    const listType = listTypeOf(list)
    return {
      ok: false,
      error: {
        code: 'list_not_shopping',
        listType,
        message: `Groceries can only be added to a shopping list; this list is ${listType === null ? 'of an unknown type' : `a ${listType} list`}.`,
      },
    }
  }

  const staples = (input.staples ?? []).filter((s): s is string => typeof s === 'string' && s.trim() !== '')
  const isStaple = (m: CoverageLine) => staples.some((s) => pantryCoversIngredient(s, m.line))

  const onList = new Set<string>()
  for (const item of input.items ?? []) {
    if (!item || item.checked || typeof item.text !== 'string') continue
    const key = ingredientMatchKey(item.text)
    if (key !== '') onList.add(key)
  }

  const skipped = new Map<string, GrocerySkip>()
  const note = (m: CoverageLine, reason: GrocerySkip['reason']) => {
    if (!skipped.has(m.key)) skipped.set(m.key, { key: m.key, name: m.parsed.item || m.key, reason })
  }

  const sources = shoppingSources(input.meals ?? [], input.pantry ?? [], input.householdSize, input.parseCache).map((s) => ({
    scale: s.scale,
    coverage: {
      ...s.coverage,
      missing: s.coverage.missing.filter((m) => {
        if (isStaple(m)) {
          note(m, 'staple')
          return false
        }
        if (onList.has(m.key)) {
          note(m, 'on_list')
          return false
        }
        return true
      }),
    },
  }))

  const additions: GroceryAddition[] = []
  const seen = new Set<string>()
  for (const item of buildShoppingList(sources)) {
    for (const text of item.lines) {
      if (text === '' || seen.has(text)) continue
      seen.add(text)
      additions.push({ key: item.key, text, recipeIds: item.recipeIds })
    }
  }
  return {
    ok: true,
    additions,
    lines: additions.map((a) => a.text),
    skipped: [...skipped.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
  }
}
