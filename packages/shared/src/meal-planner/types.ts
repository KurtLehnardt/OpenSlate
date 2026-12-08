import type { Measure, ParsedIngredient } from '../ingredients'
import type { ParseCache } from './analyze'

/** Meal slots, in the order they are planned within a day. */
export const PLAN_SLOTS = ['breakfast', 'lunch', 'dinner', 'snack'] as const
export type PlanSlot = (typeof PLAN_SLOTS)[number]

/** A calendar date as `YYYY-MM-DD`. No time and no timezone: the planner never reads a clock. */
export type DateString = string

export interface PlannerRecipe {
  id: string
  title: string
  /** Free-text ingredient lines, one per entry ("2 cups flour, sifted"). */
  ingredients: readonly string[]
  /** How many people the written quantities feed. Missing or not positive: quantities are used as written. */
  servings?: number | null
  /** Free-form tags. Case and surrounding spaces are ignored. Meal-slot tags (breakfast, lunch, dinner, snack) decide which slots the recipe fits. */
  tags?: readonly string[]
  /** Prep plus cook minutes, when known. Unknown never fails the weekday prep limit. */
  prepMinutes?: number | null
  favorite?: boolean
  /** 1 to 5 stars. 3 is neutral. */
  rating?: number | null
}

export interface PlannerPantryItem {
  /** Item name as stored ("Large eggs"). Matching goes through `pantryCoversIngredient`. */
  name: string
  /** Last day the item is good. An item is unusable on dates after this one. */
  expiresOn?: DateString | null
}

/** A recipe fixed in a slot: planned already, or locked by the user. */
export interface PlannedMeal {
  date: DateString
  slot: PlanSlot
  recipeId: string
}

/** A recipe eaten on a past date. Feeds the repeat window, recency and variety. */
export interface EatenMeal {
  date: DateString
  recipeId: string
}

export interface PlannerConstraints {
  /** Recipe must carry ALL of these tags (dietary needs: vegetarian, gluten-free). */
  includeTags?: readonly string[]
  /** Recipe must carry NONE of these tags. */
  excludeTags?: readonly string[]
  /** Recipe must not contain any of these ingredients (word-bounded match on the ingredient name: "peanut" also excludes "peanut butter", never "eggplant" for "egg"). */
  excludeIngredients?: readonly string[]
  /** Monday to Friday only: recipes with a known prep time above this are not allowed. */
  maxWeekdayPrepMinutes?: number | null
  /** The same recipe may not repeat on a date closer than this many days (7 allows the same weekday next week). Default 7. 0 turns the rule off. */
  noRepeatDays?: number
  /** Recipes that must never be picked. */
  excludeRecipeIds?: readonly string[]
  /** Slots that are already filled. They stay as they are, and count for repeats and variety. */
  alreadyPlanned?: readonly PlannedMeal[]
  /** Past meals, usually the last 14 to 28 days. */
  recentlyEaten?: readonly EatenMeal[]
}

export interface ScoreWeights {
  /** Multiplies pantry coverage (0 to 1). */
  pantry: number
  /** Maximum bonus for using pantry items that expire soon. */
  expiring: number
  /** Bonus for a favourite recipe. */
  favorite: number
  /** Per star above or below 3. */
  ratingPerStar: number
  /** Maximum bonus for not having been eaten lately. */
  recency: number
  /** Penalty when the main ingredient matches a meal on the same or an adjacent day. */
  mainRepeat: number
  /** Penalty when a non-dietary tag matches a meal on the same or an adjacent day. */
  tagRepeat: number
  /** Upper bound of the seeded jitter that separates near ties. */
  jitter: number
  /** Items that expire within this many days of the slot date earn the expiring bonus. */
  expiryHorizonDays: number
  /** Days after which a recipe counts as fully "not eaten lately". */
  recencyHorizonDays: number
}

export interface PlanOptions {
  weights?: Partial<ScoreWeights>
  /** Default true. Recipes tagged only for other slots do not fit; untagged recipes fit lunch and dinner. */
  enforceSlotFit?: boolean
  /** Default true. When nothing passes the repeat window, repeat the least recently used recipe and warn. False leaves the slot empty. */
  allowRepeatFallback?: boolean
  /** Default false. Add the ingredients of already planned slots to the shopping list too. */
  includeAlreadyPlannedInShoppingList?: boolean
  /** Keeps parsed ingredient lines between calls so a reroll skips parsing. See `createParseCache`. */
  parseCache?: ParseCache
}

export interface PlanInput {
  recipes: readonly PlannerRecipe[]
  pantry: readonly PlannerPantryItem[]
  /** First date, inclusive. */
  startDate: DateString
  /** Last date, inclusive. At most MAX_PLAN_DAYS days are planned. */
  endDate: DateString
  /** Slots to plan on every date. */
  slots: readonly PlanSlot[]
  /** People to feed. Missing quantities are scaled by householdSize / recipe servings. */
  householdSize: number
  constraints?: PlannerConstraints
  /** Same inputs and seed give the same plan. */
  seed: number | string
  options?: PlanOptions
}

export interface CoverageLine {
  /** The line as written. */
  line: string
  parsed: ParsedIngredient
  /** Match key of the ingredient (grouping key for the shopping list). */
  key: string
}

export interface CoveredLine extends CoverageLine {
  /** Name of the pantry item that covers the line. */
  pantryItem: string
  /** Days until that item expires, counted from the slot date. null when it has no expiry date. */
  expiresInDays: number | null
}

export interface RecipeCoverage {
  recipeId: string
  /** Required lines the pantry covers. */
  covered: CoveredLine[]
  /** Required lines the pantry does not cover. */
  missing: CoverageLine[]
  /** Lines with no ingredient name (blank lines are skipped, not listed here). */
  unparseable: string[]
  /** Optional lines ("garnish, optional"). They never count as missing and never reach the shopping list. */
  optional: Array<CoverageLine & { covered: boolean }>
  /** covered / (covered + missing), 0 to 1. 0 when there are no required lines. */
  coverage: number
}

export interface ScoreBreakdown {
  total: number
  pantry: number
  expiring: number
  favorite: number
  rating: number
  recency: number
  mainRepeat: number
  tagRepeat: number
  jitter: number
}

export interface PlanReason {
  code:
    | 'pantry_coverage'
    | 'expiring'
    | 'favorite'
    | 'rating'
    | 'recency'
    | 'variety'
    | 'repeat_main'
    | 'repeat_tag'
    | 'repeat_fallback'
    | 'locked'
    | 'no_recipes'
    | 'no_eligible_recipe'
  text: string
}

export interface PlannedSlot {
  date: DateString
  slot: PlanSlot
  /** null for an empty slot. */
  recipeId: string | null
  /** planned: picked by the planner. locked: came from alreadyPlanned. empty: nothing eligible. */
  source: 'planned' | 'locked' | 'empty'
  reasons: PlanReason[]
  /** Present on planned slots. */
  score?: ScoreBreakdown
  /** Present on planned and locked slots whose recipe is known. Computed for this slot's date. */
  coverage?: RecipeCoverage
}

export interface ShoppingItem {
  /** Match key of the ingredient: the grouping key. */
  key: string
  /** Display name, from the first line that named it. */
  name: string
  /** Amounts that could not be added together stay separate ("2 cups" and "1 can"). */
  measures: Measure[]
  /** The measures as text, with the name: "1 1/8 cups flour". */
  lines: string[]
  /** Recipes that need it, sorted. */
  recipeIds: string[]
}

export type WarningCode =
  | 'invalid_input'
  | 'no_recipes'
  | 'slots_empty'
  | 'repeat_relaxed'
  | 'fewer_recipes_than_slots'
  | 'unparseable_lines'
  | 'duplicate_recipe_id'
  | 'unknown_recipe'
  | 'internal_error'

export interface PlanWarning {
  code: WarningCode
  message: string
  date?: DateString
  slot?: PlanSlot
  recipeId?: string
}

export interface MealPlan {
  /** One entry per date and requested slot, ordered by date and then slot. */
  slots: PlannedSlot[]
  /** Missing ingredients of the planned slots, merged and grouped by match key, sorted by key. Input for P5. */
  shoppingList: ShoppingItem[]
  warnings: PlanWarning[]
  seed: number | string
  /** Bumps when scoring or output semantics change. */
  plannerVersion: number
}
