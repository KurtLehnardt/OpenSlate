/**
 * The "Plan my week" review sheet's brain (meal planning P7, issue #80).
 *
 * PURE: no React, no database, no clock. Everything the sheet shows or sends
 * is computed here from plain data, so it can be tested in Node:
 *
 *   state + data  ->  planner input  ->  planMeals  ->  rows, shopping preview,
 *                                                       the plan to apply, apply options
 *
 * The sheet keeps a `ReviewState` in a reducer. The state holds the user's
 * decisions (what is locked, opened, skipped, chosen) and the working
 * plan. It does not hold the planner's answer twice: rows and the shopping
 * preview are derived from it.
 *
 * Decisions that matter
 *   - A meal already in a slot is LOCKED by default (critic notes for #79). The
 *     user opens it ("Replace") to let the planner fill the slot; applying then
 *     passes that slot in `replace`, otherwise `applyMealPlan` keeps the meal.
 *   - Locking a proposal pins its recipe: Shuffle and Swap on other slots plan
 *     around it, and apply still WRITES it (it stays `planned`, not `locked`).
 *   - Swap changes ONE slot, to the recipe the user chose from the other ideas
 *     (./swap). Nothing else in the week moves. A later re-plan holds the chosen
 *     recipe like a pinned one; Shuffle lets it go.
 *   - A pinned or chosen recipe that the food settings or the meal no longer
 *     allow is not held: the slot is planned again, the lock or the choice ends
 *     with it, and the user is told (`lostNotice`).
 *   - "Ask AI to change this plan" (lib/ai/meal-plan-ai.ts) changes only proposals
 *     that nobody locked or chose (`aiPlaces`). A re-plan holds them like chosen
 *     ones, Shuffle lets them go, and "Undo AI changes" brings back the entries
 *     they replaced. After a re-plan those may not fit any more: Undo then plans
 *     the week again with the same seed and without AI, on the data of now.
 *   - The household's foods to leave out are read live (`ReviewData.food`), not
 *     only when the sheet opens. Any change to a recipe plans the week again.
 *   - A slot the user skips is passed to the planner as kept empty on purpose
 *     ("a night out") and is not applied.
 *   - Planning-relevant options (week, slots, diet, excluded ingredients)
 *     reset the per-slot decisions, since a pinned recipe may no longer fit.
 */
import {
  PLAN_SLOTS,
  dateRange,
  planMeals,
  type MealPlan,
  type ParseCache,
  type PlannedMeal,
  type PlannedSlot,
  type PlanInput,
  type PlannerPantryItem,
  type PlannerRecipe,
  type PlanSlot,
  createSuggestCache,
  type SuggestCache,
} from '@skylite/shared'
import { addDaysToKey, shortDateLabel } from '../meal-week'
import { groceryAdditions, type GroceryResult } from './grocery'
import type { ApplyOptions, ApplySummary, AppliedSlot, SkipReason, SlotRef, VisitFood } from './apply'
import { groceriesTarget, isShoppingList } from '../list-types'
import { effectiveSlots, categoriesFromOverrides } from './categories'
import type { MealPlanSettings } from './settings'
import type { MealRecord, MealSeriesRecord } from '../db/rows'
import { dishesOf, linkedRecipeIds } from '../meal-dishes'
import { occurrencesBySlot } from '../meal-repeat'
import { joinNames } from '../member-assign'
import type { MealHistory } from '../recipe-ideas/history'
import { checkRecipe, hasFoodRules, type Refusal } from '../recipe-ideas/food-check'
import { notKnownText } from '../recipe-ideas/words'
import { planLines, rowWordSteps, type RowFacts, type RowWords } from './idea-words'

// --- Keys and labels -------------------------------------------------------------------------------

/** `YYYY-MM-DD|slot`. */
export type SlotKey = string
export const slotKey = (date: string, slot: string): SlotKey => `${date}|${slot}`

const SLOT_LABELS: Readonly<Record<PlanSlot, string>> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' }
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** The name of a slot: the household's own (`names`, from lib/meal-plan/categories.ts) or the default. */
export const slotLabel = (slot: PlanSlot, names?: Readonly<Partial<Record<PlanSlot, string>>>): string => names?.[slot] ?? SLOT_LABELS[slot]

/** `Tue 8` for a `YYYY-MM-DD` key. */
export function dayLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  if (!y || !m || !d) return date
  return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d}`
}

/** `Tue 8 dinner`, for messages and accessibility labels. */
export function slotName(date: string, slot: PlanSlot, names?: Readonly<Partial<Record<PlanSlot, string>>>): string {
  return `${dayLabel(date)} ${names?.[slot] ?? slot}`
}

// --- Data and state -----------------------------------------------------------------------------------

/** A meal already in a slot (a meals row, reduced). */
export interface ExistingMeal {
  id: string
  /** The first dish's recipe (meals.recipe_id): what a proposal of the same recipe leaves unchanged. */
  recipeId: string | null
  title: string
  /**
   * The recipe of every linked dish, in dish order, the first dish's included
   * (lib/meal-dishes.ts linkedRecipeIds). Absent: only `recipeId`.
   */
  linkedRecipeIds?: readonly string[]
}

/**
 * A meals row as the review reads it. The title names every dish ("Tacos,
 * rice and beans"), so a row that keeps or replaces the meal says what a
 * Replace drops: a replaced meal keeps only the planned recipe (design section 9).
 */
export function existingMealOf(meal: Pick<MealRecord, 'id' | 'title' | 'recipe_id' | 'first_dish_id' | 'extra_dishes'>): ExistingMeal {
  const dishes = dishesOf(meal)
  return { id: meal.id, recipeId: meal.recipe_id, title: joinNames(dishes.map((d) => d.title)), linkedRecipeIds: linkedRecipeIds(meal) }
}

type ExistingRow = Pick<MealRecord, 'id' | 'date' | 'meal_type' | 'title' | 'recipe_id' | 'first_dish_id' | 'extra_dishes'>

/**
 * The week's existing slots for planning (meal planner depth P6, design
 * section 9): a slot counts as existing when it has a meals row or a repeating
 * meal occurs in it (seriesOccurrences, so a skipped day is not existing). Its
 * recipe (what a proposal of the same recipe leaves unchanged) is the meal's
 * first dish's, or, when only repeats fall on the day, the first linked dish of
 * the oldest one. Every linked dish of the meal and of every occurrence is in
 * `linkedRecipeIds`, so the planner sees them all (fixedMeals, sideDishes,
 * pastMeals) and "include existing meals" buys them all.
 */
export function existingSlots(
  meals: readonly ExistingRow[],
  series: readonly MealSeriesRecord[],
  from: string,
  to: string
): Map<SlotKey, ExistingMeal> {
  const occurring = occurrencesBySlot(series, from, to)
  const mealAt = new Map(meals.map((m) => [slotKey(m.date, m.meal_type), m]))
  const out = new Map<SlotKey, ExistingMeal>()
  for (const key of new Set([...mealAt.keys(), ...occurring.keys()])) {
    const meal = mealAt.get(key) ?? null
    const repeats = occurring.get(key) ?? []
    const rows = [...(meal ? [meal] : []), ...repeats]
    const titles = rows.flatMap((r) => dishesOf(r).map((d) => d.title))
    const linked = rows.flatMap((r) => linkedRecipeIds(r))
    out.set(key, {
      id: meal?.id ?? repeats[0].id,
      recipeId: meal ? meal.recipe_id : (linkedRecipeIds(repeats[0])[0] ?? null),
      title: joinNames(titles),
      linkedRecipeIds: linked,
    })
  }
  return out
}

/** Every linked dish's recipe of an existing meal, in dish order (meal planner depth, design section 9). */
export const linkedOf = (meal: ExistingMeal): readonly string[] => meal.linkedRecipeIds ?? (meal.recipeId ? [meal.recipeId] : [])

/** What the planner and the previews read. Loaded by the sheet, never changed by the reducer. */
export interface ReviewData {
  recipes: readonly PlannerRecipe[]
  pantry: readonly PlannerPantryItem[]
  /** Names of pantry items flagged as staples. */
  staples: readonly string[]
  /** Meals already in the week (any meal type), by slot. */
  existing: ReadonlyMap<SlotKey, ExistingMeal>
  /** When each recipe was made and is planned, also outside the week (lib/recipe-ideas/history.ts). Absent: the week only. */
  history?: MealHistory
  /** People to plan for: the saved family size, else the number of members (planningHouseholdSize). */
  householdSize: number
  /** Meal preferences (lib/meal-prefs.ts). Restrictions are hard planner filters; absent means none. */
  dietaryRestrictions?: readonly string[]
  /**
   * The household's foods to leave out, diet and tags as they are stored now (settings.meal_plan). The foods count at
   * once; the diet and the tags are what the sheet's own options followed last (the 'stored' action).
   */
  food?: VisitFood['known'] & { excludeIngredients: readonly string[] }
  /**
   * Whether the food rules had the ingredients of a recipe to look at (lib/recipe-ideas/suggestions.ts). Where they had
   * not, the rows and Swap say so. Absent: nothing is said.
   */
  ingredientsKnown?: (recipeId: string) => boolean
  /** Recipes with "Never suggest" or "Not tonight": Swap does not offer them as ideas. "Choose a recipe" lists them. */
  putAside?: readonly string[]
  /** Preferred cuisines: a soft score bonus in the planner. Absent means none. */
  preferredCuisines?: readonly string[]
  /** Household no-repeat window in days (settings.noRepeatDays). Undefined: the planner's default. */
  noRepeatDays?: number
  /** Today in the household time zone (`YYYY-MM-DD`). Days before it are past. Null: nothing is past. */
  today?: string | null
  /** Keeps parsed ingredient lines between plans, so a Shuffle or Swap skips parsing. */
  parseCache?: ParseCache
  /** What the recipe ideas keep between calculations: one for the lists of ideas, one for the rows. */
  ideaCache?: { list: SuggestCache; row: SuggestCache }
  /** The words under the rows, kept between drawings. Absent: worked out every time. */
  rowWords?: KeptRowWords
  /** The household's names for the meal categories (lib/meal-plan/categories.ts), for the rows. Absent: the defaults. */
  categoryNames?: Readonly<Partial<Record<PlanSlot, string>>>
  /** Categories the household hides right now (lib/meal-plan/categories.ts). A plan never reads or writes them, whatever the sheet's options say. */
  hiddenSlots?: readonly PlanSlot[]
}

/** The slots the planner gets: the sheet's, without hidden categories (all hidden: the first shown one). */
export function plannedSlots(options: Pick<ReviewOptions, 'slots'>, data: Pick<ReviewData, 'hiddenSlots'>): PlanSlot[] {
  const hidden = data.hiddenSlots ?? []
  const kept = options.slots.filter((s) => !hidden.includes(s))
  if (kept.length > 0 || hidden.length === 0) return kept.length > 0 ? [...kept] : [...options.slots]
  const first = PLAN_SLOTS.find((s) => !hidden.includes(s))
  return first ? [first] : [...options.slots]
}

export interface ReviewOptions {
  /** First day of the planned week, `YYYY-MM-DD`. The week is seven days. */
  startDate: string
  slots: readonly PlanSlot[]
  /** Dietary tags every recipe must carry (includeTags). Starts from the household's meal planning settings; changing it here lasts for this visit only. */
  diet: readonly string[]
  /**
   * Ingredients to leave out (excludeIngredients). A convenience filter, not an allergy guarantee. Starts from the
   * settings, like diet. Always includes `lockedExclusions`: the sheet can add to the list for a visit, never remove
   * the household's own.
   */
  excludeIngredients: readonly string[]
  /** The household's excluded ingredients (settings), which a visit cannot remove. Changed only in Settings > Meal planning. */
  lockedExclusions: readonly string[]
  /** Tags to leave out (excludeTags). Starts from the settings, like diet. */
  excludeTags: readonly string[]
  /** Add the planned meals to the calendar. */
  calendar: boolean
  /** Add what is missing to a shopping list. */
  groceries: boolean
  /** The target shopping list, or null for none chosen. */
  listId: string | null
  /** Also buy for meals already planned that week. */
  includeExisting: boolean
  /** Plan days before today too. Default false: no past meals, events or groceries. */
  includePast: boolean
}

export interface ReviewState {
  options: ReviewOptions
  /** Bumped by Shuffle. */
  seed: number
  /** The working plan; null until the first plan comes back. */
  plan: MealPlan | null
  /** Proposals the user locked. */
  pinned: Readonly<Record<SlotKey, true>>
  /** Existing meals the user opened for replacement. */
  opened: Readonly<Record<SlotKey, true>>
  /** Empty slots the user chose to leave empty. */
  skipped: Readonly<Record<SlotKey, true>>
  /** Recipes the user chose with Swap. A re-plan keeps them. */
  chosen: Readonly<Record<SlotKey, string>>
  /** Meals that AI changed, with the entry it replaced. Null: the week was planned again since, so that entry is out of date. */
  ai: Readonly<Record<SlotKey, PlannedSlot | null>>
  /** Bumped when Undo needs a new plan although nothing else changed. */
  replans: number
  /** A plan is being computed. */
  busy: boolean
  /** One line for the user (a choice that could not be taken). */
  notice: string | null
}

export const DEFAULT_SLOTS: readonly PlanSlot[] = ['dinner']

export function initialOptions(startDate: string, listId: string | null = null): ReviewOptions {
  return {
    startDate,
    slots: DEFAULT_SLOTS,
    diet: [],
    excludeIngredients: [],
    lockedExclusions: [],
    excludeTags: [],
    calendar: true,
    groceries: true,
    listId,
    includeExisting: false,
    includePast: false,
  }
}

/**
 * The sheet's starting options from the household's meal planning settings
 * (households.settings.meal_plan, see ./settings): the meals to plan, diet,
 * excluded ingredients and tags, "add to calendar" and the target list. The
 * sheet may change any of them; that lasts for the visit and is never written
 * back. `lists` are the household's shopping lists: a saved list that no longer
 * exists (or is not a shopping list) falls back like an unset one.
 */
export function optionsFromSettings(
  startDate: string,
  settings: MealPlanSettings,
  lists: readonly { id: string; list_type?: string | null; is_default?: boolean | null }[] = []
): ReviewOptions {
  return {
    ...initialOptions(startDate, resolveTargetListId(settings.listId, lists)),
    // Hidden categories are not planned; with none left, the first shown category (never silently dinner).
    slots: effectiveSlots(settings.slots, categoriesFromOverrides(settings.categories)),
    diet: [...settings.diet],
    excludeIngredients: [...settings.excludeIngredients],
    lockedExclusions: [...settings.excludeIngredients],
    excludeTags: [...settings.excludeTags],
    calendar: settings.addToCalendar,
  }
}

/**
 * The shopping list groceries go to by default: the saved one when it is still
 * a shopping list, else the household's default shopping list (groceriesTarget),
 * else null.
 */
export function resolveTargetListId(
  preferredId: string | null,
  lists: readonly { id: string; list_type?: string | null; is_default?: boolean | null }[]
): string | null {
  const shopping = lists.filter(isShoppingList)
  if (preferredId && shopping.some((l) => l.id === preferredId)) return preferredId
  return groceriesTarget(shopping)?.id ?? null
}

/**
 * A session's excluded ingredients: every household exclusion plus the session's own picks, case and spacing
 * ignored, household spelling first. The household's can never be dropped by what the session sends.
 */
export function mergeExclusions(locked: readonly string[], picked: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const name of [...locked, ...picked]) {
    const key = name.trim().replace(/\s+/g, ' ').toLowerCase()
    if (key === '' || seen.has(key)) continue
    seen.add(key)
    out.push(name)
  }
  return out
}

export function initialState(options: ReviewOptions): ReviewState {
  return { options, seed: 1, plan: null, pinned: {}, opened: {}, skipped: {}, chosen: {}, ai: {}, replans: 0, busy: true, notice: null }
}

export const weekEnd = (startDate: string): string => addDaysToKey(startDate, 6)

/** First day the planner fills: today when the week has started and past days are off. */
export function planStart(options: Pick<ReviewOptions, 'startDate' | 'includePast'>, today?: string | null): string {
  return !options.includePast && today && today > options.startDate ? today : options.startDate
}

/** True when `date` is before today and past days are not included. */
export const isPastDate = (date: string, options: Pick<ReviewOptions, 'includePast'>, today?: string | null): boolean =>
  !options.includePast && !!today && date < today

/** True when the week shown has days before today (the "include past days" option makes sense). */
export const weekHasPast = (startDate: string, today?: string | null): boolean => !!today && today > startDate

/** Milliseconds a re-plan waits after a change, so a burst of chip taps plans once. The first plan does not wait. */
export const PLAN_DEBOUNCE_MS = 250
export const debounceDelay = (state: Pick<ReviewState, 'plan'>): number => (state.plan === null ? 0 : PLAN_DEBOUNCE_MS)

/** Every slot the sheet plans, in date then meal order. */
export function slotRefs(options: Pick<ReviewOptions, 'startDate' | 'slots'>): SlotRef[] {
  const dates = dateRange(options.startDate, weekEnd(options.startDate))
  const slots = PLAN_SLOTS.filter((s) => options.slots.includes(s))
  return dates.flatMap((date) => slots.map((slot) => ({ date, slot })))
}

// --- Reducer ----------------------------------------------------------------------------------------------

export type ReviewAction =
  /** The sheet opened: every decision of an earlier visit (a cancelled Replace, a lock) is dropped. */
  | { type: 'open'; startDate: string; options?: ReviewOptions }
  | { type: 'options'; patch: Partial<ReviewOptions> }
  | { type: 'shuffle' }
  /** `notice`: what the plan lost (`lostNotice`). */
  | { type: 'planned'; plan: MealPlan; notice?: string | null }
  /** The stored diet or tags changed under the open sheet: what is new in them counts for this visit too. */
  | { type: 'stored'; diet: readonly string[]; excludeTags: readonly string[] }
  /** Another recipe for one slot, from Swap. */
  | { type: 'choose'; key: SlotKey; recipeId: string }
  /** What an answer of the AI changes (lib/ai/meal-plan-ai.ts), after every check. */
  | { type: 'aiChanged'; changes: readonly AiChange[] }
  | { type: 'undoAi' }
  | { type: 'notice'; message: string }
  | { type: 'planFailed'; message: string }
  | { type: 'busy' }
  | { type: 'toggleLock'; key: SlotKey }
  | { type: 'toggleOpen'; key: SlotKey }
  | { type: 'toggleSkip'; key: SlotKey }
  | { type: 'dismissNotice' }

/** Options that change what the planner may pick. A change drops the per-slot decisions. */
function planningChanged(a: ReviewOptions, b: ReviewOptions): boolean {
  return (
    a.startDate !== b.startDate ||
    a.includePast !== b.includePast ||
    a.slots.join() !== b.slots.join() ||
    a.diet.join('\u0000') !== b.diet.join('\u0000') ||
    a.excludeIngredients.join('\u0000') !== b.excludeIngredients.join('\u0000') ||
    a.excludeTags.join('\u0000') !== b.excludeTags.join('\u0000')
  )
}

/** Another recipe for one slot, from an answer of the AI. */
export interface AiChange {
  key: SlotKey
  recipeId: string
}

/**
 * The entries that AI may change: proposals that nobody locked, chose with Swap or left empty. A meal that is there
 * already counts only when the user opened it with Replace.
 */
export const aiPlaces = (state: ReviewState, data: ReviewData): PlannedSlot[] =>
  proposals(state, data).filter((s) => mayAiChange(state, slotKey(s.date, s.slot)))

const mayAiChange = (state: ReviewState, key: SlotKey): boolean => !state.pinned[key] && !state.chosen[key] && !state.skipped[key]

/** The meals that "Undo AI changes" gives back. One that the user locked since is the user's own decision and stays. */
export const undoableAi = (state: Pick<ReviewState, 'ai' | 'pinned'>): SlotKey[] => Object.keys(state.ai).filter((key) => !state.pinned[key])

const toggled = <T extends Record<string, unknown>>(m: T, key: string, value: unknown): T => {
  const next: Record<string, unknown> = { ...m }
  if (key in next) delete next[key]
  else next[key] = value
  return next as T
}

const without = <T>(m: Readonly<Record<string, T>>, key: string): Readonly<Record<string, T>> => {
  if (!(key in m)) return m
  const { [key]: _gone, ...rest } = m
  return rest
}

/** The proposed recipe of each slot. */
const dishesBySlot = (plan: MealPlan | null): Map<SlotKey, string> =>
  new Map((plan?.slots ?? []).flatMap((s) => (s.source === 'planned' && s.recipeId ? [[slotKey(s.date, s.slot), s.recipeId] as const] : [])))

export function reviewReducer(state: ReviewState, action: ReviewAction): ReviewState {
  switch (action.type) {
    case 'open':
      return initialState(action.options ?? initialOptions(action.startDate))
    case 'options': {
      // lockedExclusions is set only by 'open' (from the settings): a patch cannot change it, so the household's
      // exclusions stay whatever the patch says.
      const { lockedExclusions: _ignored, ...patch } = action.patch
      const options = { ...state.options, ...patch }
      if ('excludeIngredients' in patch) {
        options.excludeIngredients = mergeExclusions(state.options.lockedExclusions, options.excludeIngredients)
      }
      if (!planningChanged(state.options, options)) return { ...state, options }
      return { ...state, options, pinned: {}, opened: {}, skipped: {}, chosen: {}, ai: {}, busy: true, notice: null, plan: state.plan }
    }
    case 'shuffle':
      // Pins, opened meals and skipped slots stay; what was chosen with Swap or by AI is not locked, so it is planned again.
      // A locked meal keeps its mark.
      return { ...state, seed: state.seed + 1, chosen: {}, ai: Object.fromEntries(Object.entries(state.ai).filter(([key]) => state.pinned[key])), busy: true, notice: null }
    case 'busy':
      return state.busy ? state : { ...state, busy: true }
    case 'planned': {
      // A lock or a choice is for its dish. Where the new plan has another one, or none, it ends.
      const before = dishesBySlot(state.plan)
      const now = dishesBySlot(action.plan)
      const stays = <T>(held: Readonly<Record<SlotKey, T>>): Readonly<Record<SlotKey, T>> =>
        Object.fromEntries(Object.entries(held).filter(([key]) => now.has(key) && now.get(key) === before.get(key)))
      const ai = Object.fromEntries(Object.keys(stays(state.ai)).map((key) => [key, null]))
      return { ...state, plan: action.plan, busy: false, pinned: stays(state.pinned), chosen: stays(state.chosen), ai, notice: action.notice ?? state.notice }
    }
    case 'stored': {
      const { diet, excludeTags } = state.options
      const more = (have: readonly string[], add: readonly string[]) => [...have, ...add.filter((tag) => !have.includes(tag))]
      const options = { ...state.options, diet: more(diet, action.diet), excludeTags: more(excludeTags, action.excludeTags) }
      return planningChanged(state.options, options) ? { ...state, options, busy: true } : state
    }
    case 'planFailed':
      return { ...state, busy: false, notice: action.message }
    case 'choose': {
      const slots = state.plan?.slots ?? []
      const entry = slots.find((x) => slotKey(x.date, x.slot) === action.key)
      if (!state.plan || !entry || entry.source !== 'planned' || state.pinned[action.key]) return state
      const next: PlannedSlot = { date: entry.date, slot: entry.slot, recipeId: action.recipeId, source: 'planned', reasons: [] }
      return {
        ...state,
        plan: { ...state.plan, slots: slots.map((x) => (x === entry ? next : x)) },
        chosen: { ...state.chosen, [action.key]: action.recipeId },
        ai: without(state.ai, action.key),
        notice: null,
      }
    }
    case 'aiChanged': {
      if (!state.plan) return state
      const wanted = new Map(action.changes.map((c) => [c.key, c.recipeId]))
      let ai = state.ai
      const slots = state.plan.slots.map((entry): PlannedSlot => {
        const key = slotKey(entry.date, entry.slot)
        const recipeId = wanted.get(key)
        if (recipeId === undefined || recipeId === entry.recipeId || entry.source !== 'planned' || !mayAiChange(state, key)) return entry
        // A second request can change the same meal again. Undo still goes back to the plan without AI.
        const before = key in ai ? ai[key] : entry
        if (before?.recipeId === recipeId) {
          ai = without(ai, key)
          return before
        }
        ai = { ...ai, [key]: before }
        return { date: entry.date, slot: entry.slot, recipeId, source: 'planned', reasons: [] }
      })
      return ai === state.ai ? state : { ...state, plan: { ...state.plan, slots }, ai }
    }
    case 'undoAi': {
      const undone = new Set(undoableAi(state))
      if (!state.plan || undone.size === 0) return state
      const ai = Object.fromEntries(Object.entries(state.ai).filter(([key]) => !undone.has(key)))
      if ([...undone].some((key) => state.ai[key] === null)) return { ...state, ai, replans: state.replans + 1, busy: true }
      const slots = state.plan.slots.map((entry) => {
        const key = slotKey(entry.date, entry.slot)
        return (undone.has(key) && state.ai[key]) || entry
      })
      return { ...state, plan: { ...state.plan, slots }, ai }
    }
    case 'notice':
      return { ...state, notice: action.message }
    case 'toggleLock': {
      const entry = state.plan?.slots.find((s) => slotKey(s.date, s.slot) === action.key)
      if (!entry || entry.source !== 'planned') return state
      return { ...state, pinned: toggled(state.pinned, action.key, true) }
    }
    case 'toggleOpen':
      return { ...state, opened: toggled(state.opened, action.key, true), chosen: without(state.chosen, action.key), ai: without(state.ai, action.key), busy: true, notice: null }
    case 'toggleSkip':
      return { ...state, skipped: toggled(state.skipped, action.key, true), chosen: without(state.chosen, action.key), ai: without(state.ai, action.key), busy: true, notice: null }
    case 'dismissNotice':
      return state.notice === null ? state : { ...state, notice: null }
  }
}

// --- Planner input ------------------------------------------------------------------------------------------

const recipeTexts = new WeakMap<readonly PlannerRecipe[], string>()

/** Everything the planner reads of the recipes, as text. Kept per list: the key is asked for at every drawing. */
function recipesText(recipes: readonly PlannerRecipe[]): string {
  let text = recipeTexts.get(recipes)
  if (text === undefined) recipeTexts.set(recipes, (text = JSON.stringify(recipes)))
  return text
}

/**
 * A string that changes when a full re-plan is needed: the planning options and
 * the food settings, the seed, the user's open/skip decisions and the data the
 * plan reads, down to the text of every recipe: an ingredient that was added may
 * be one that the family leaves out. The sheet re-plans when it changes. Pins and
 * chosen recipes are NOT in it: locking a proposal does not change the plan, and
 * a Swap changes one slot.
 */
export function planKey(state: ReviewState, data: ReviewData): string {
  const o = state.options
  const existing = [...data.existing]
    .map(([k, m]) => `${k}=${m.recipeId ?? m.title}${m.linkedRecipeIds?.length ? `+${m.linkedRecipeIds.join(',')}` : ''}`)
    .sort()
  const rest = JSON.stringify([
    o.startDate,
    o.includePast,
    data.today ?? null,
    plannedSlots(o, data),
    constraintsOf(state, data),
    state.seed,
    state.replans,
    Object.keys(state.opened).sort(),
    Object.keys(state.skipped).sort(),
    data.pantry.length,
    existing,
    historyMeals(state, data).map((m) => `${m.date}:${m.recipeId}`).sort(),
  ])
  return rest + recipesText(data.recipes)
}

/** Meals of days before the planned range that still count for repeats and variety: every linked dish of each. */
export function pastMeals(state: ReviewState, data: ReviewData): { date: string; recipeId: string }[] {
  const from = planStart(state.options, data.today)
  const out: { date: string; recipeId: string }[] = []
  for (const [key, meal] of data.existing) {
    const date = key.split('|')[0]
    if (date < from) for (const recipeId of linkedOf(meal)) out.push({ date, recipeId })
  }
  return out
}

/**
 * The other linked dishes of the meals inside the planned range (design
 * section 9): the planner takes one recipe per slot (the first linked dish,
 * through fixedMeals), so every later one goes to `recentlyEaten` with its
 * date, and the no-repeat window counts it on both sides: a side planned on
 * Monday is not proposed on Tuesday.
 */
export function sideDishes(state: ReviewState, data: ReviewData): { date: string; recipeId: string }[] {
  const from = planStart(state.options, data.today)
  const out: { date: string; recipeId: string }[] = []
  for (const [key, meal] of data.existing) {
    // An opened slot is being replaced, which clears its extra dishes: they no longer count.
    if (state.opened[key]) continue
    const date = key.split('|')[0]
    if (date >= from) for (const recipeId of linkedOf(meal).slice(1)) out.push({ date, recipeId })
  }
  return out
}

/**
 * The meals of the history: for each recipe the last day before today and the
 * planned days from today on, so a week planned ahead knows what this week
 * holds. A meal the user opened for replacement does not count for its recipes
 * on that day.
 */
export function historyMeals(state: ReviewState, data: ReviewData): { date: string; recipeId: string }[] {
  const replaced = new Set<string>()
  for (const key of Object.keys(state.opened)) {
    const meal = data.existing.get(key)
    if (meal) for (const recipeId of linkedOf(meal)) replaced.add(`${key.split('|')[0]}|${recipeId}`)
  }
  const out: { date: string; recipeId: string }[] = []
  for (const [recipeId, { lastDate, upcoming }] of data.history ?? []) {
    for (const date of lastDate === null ? upcoming : [lastDate, ...upcoming]) {
      if (!replaced.has(`${date}|${recipeId}`)) out.push({ date, recipeId })
    }
  }
  return out
}

/** What the planner's no-repeat window counts besides the slots: past meals, side dishes and the history. */
const eatenMeals = (state: ReviewState, data: ReviewData) => [
  ...pastMeals(state, data),
  ...sideDishes(state, data),
  ...historyMeals(state, data),
]

interface Held {
  key: SlotKey
  entry: PlannedSlot
  /** Undefined when the recipe was deleted. */
  recipe: PlannerRecipe | undefined
  /** Why a re-plan may not keep it. Null: it may. */
  lost: Refusal | 'gone' | null
}

/** The pinned proposals and the ones chosen with Swap or by AI, and whether a re-plan keeps each. */
function heldProposals(state: ReviewState, data: ReviewData): Held[] {
  const held = new Set([state.pinned, state.chosen, state.ai].flatMap((slots) => Object.keys(slots)))
  if (held.size === 0) return []
  const constraints = constraintsOf(state, data)
  return (state.plan?.slots ?? []).flatMap((entry): Held[] => {
    const key = slotKey(entry.date, entry.slot)
    if (!held.has(key) || entry.source !== 'planned' || !entry.recipeId) return []
    const recipe = data.recipes.find((r) => r.id === entry.recipeId)
    return [{ key, entry, recipe, lost: recipe ? checkRecipe(recipe, entry.slot, entry.date, constraints, data.ideaCache?.row).refused : 'gone' }]
  })
}

/** The most dishes that `lostNotice` names. */
const MAX_LOST = 3

/**
 * What to tell the user when a re-plan took a locked or chosen dish away: which one, and why. Null when `plan` has them
 * all. A slot that the user left empty, a day that is over and a hidden meal are not told: their rows say it.
 */
export function lostNotice(state: ReviewState, data: ReviewData, plan: MealPlan): string | null {
  const now = new Map(plan.slots.map((s) => [slotKey(s.date, s.slot), s]))
  const lines = heldProposals(state, data).flatMap(({ key, entry, recipe, lost }): string[] => {
    const next = now.get(key)
    if (!next || (next.source === 'planned' && next.recipeId === entry.recipeId) || state.skipped[key]) return []
    const where = slotName(entry.date, entry.slot, data.categoryNames)
    const dish = recipe?.title ?? 'The dish'
    const meal = state.opened[key] ? undefined : data.existing.get(key)
    // The dish itself is planned there now, by this Apply or on another device: nothing is lost.
    if (meal && linkedOf(meal).includes(entry.recipeId!)) return []
    if (meal) return [`${where} has a meal by now, so ${recipe?.title ?? 'the dish'} is not in the plan any more.`]
    const again = `${where} was planned again.`
    switch (lost) {
      case 'unsuitable':
        return [`${dish} does not fit your food settings any more. ${again}`]
      case 'other_meal':
        return [`${dish} is not a recipe for ${data.categoryNames?.[entry.slot] ?? entry.slot} any more. ${again}`]
      case 'unchecked':
        return [`${dish} could not be checked against your food settings. ${again}`]
      case 'gone':
        return [`The recipe for ${where} was deleted. ${again}`]
      case null:
        return [`${dish} could not stay. ${again}`]
    }
  })
  if (lines.length === 0) return null
  const more = lines.length - MAX_LOST
  return [...lines.slice(0, MAX_LOST), ...(more > 0 ? [`${more} more ${more === 1 ? 'dish was' : 'dishes were'} planned again.`] : [])].join(' ')
}

/** Slots held fixed while planning: existing meals not opened, pinned and chosen proposals, skipped slots. */
export function fixedMeals(state: ReviewState, data: ReviewData): PlannedMeal[] {
  const out: PlannedMeal[] = []
  const from = planStart(state.options, data.today)
  for (const [key, meal] of data.existing) {
    if (state.opened[key]) continue
    const [date, slot] = key.split('|')
    if (date < from) continue
    // The planner takes one recipe per slot: the first linked dish (the others are sideDishes).
    out.push({ date, slot: slot as PlanSlot, recipeId: linkedOf(meal)[0] ?? null })
  }
  for (const { key, entry, lost } of heldProposals(state, data)) {
    if (lost !== null || (data.existing.has(key) && !state.opened[key])) continue
    out.push({ date: entry.date, slot: entry.slot, recipeId: entry.recipeId })
  }
  for (const key of Object.keys(state.skipped)) {
    if (data.existing.has(key)) continue
    const [date, slot] = key.split('|')
    out.push({ date, slot: slot as PlanSlot, recipeId: null })
  }
  return out
}

function baseInput(state: ReviewState, data: ReviewData): Omit<PlanInput, 'seed' | 'constraints'> {
  const o = state.options
  return {
    recipes: data.recipes,
    pantry: data.pantry,
    startDate: planStart(o, data.today),
    endDate: weekEnd(o.startDate),
    slots: plannedSlots(o, data),
    householdSize: data.householdSize,
    ...(data.preferredCuisines && data.preferredCuisines.length > 0 ? { preferredCuisines: data.preferredCuisines } : {}),
    options: { parseCache: data.parseCache },
  }
}

export const constraintsOf = (state: ReviewState, data: Pick<ReviewData, 'noRepeatDays' | 'dietaryRestrictions' | 'food'>) => ({
  includeTags: state.options.diet,
  // Something that is not a list goes to the engine as it is, which says so.
  ...(data.dietaryRestrictions && !(Array.isArray(data.dietaryRestrictions) && data.dietaryRestrictions.length === 0) ? { dietaryRestrictions: data.dietaryRestrictions } : {}),
  excludeIngredients: mergeExclusions(data.food?.excludeIngredients ?? [], state.options.excludeIngredients),
  excludeTags: state.options.excludeTags,
  ...(data.noRepeatDays !== undefined ? { noRepeatDays: data.noRepeatDays } : {}),
})

/** The whole week: fills every slot that is not fixed. */
export function planWeekInput(state: ReviewState, data: ReviewData): PlanInput {
  return {
    ...baseInput(state, data),
    seed: `week-${state.seed}`,
    constraints: { ...constraintsOf(state, data), alreadyPlanned: fixedMeals(state, data), recentlyEaten: eatenMeals(state, data) },
  }
}

/** Run the planner and put the pinned and chosen recipes back as proposals (the planner returns them as locked). */
export function planWeek(state: ReviewState, data: ReviewData): MealPlan {
  // The whole week is past: nothing to plan.
  if (planStart(state.options, data.today) > weekEnd(state.options.startDate)) return emptyPlan(state)
  const plan = planMeals(planWeekInput(state, data))
  const before = new Map((state.plan?.slots ?? []).map((s) => [slotKey(s.date, s.slot), s]))
  const slots = plan.slots.map((s) => {
    const key = slotKey(s.date, s.slot)
    const held = state.pinned[key] || state.chosen[key] || key in state.ai ? before.get(key) : undefined
    return held && held.source === 'planned' && held.recipeId === s.recipeId && s.source === 'locked' ? held : s
  })
  return { ...plan, slots }
}

function emptyPlan(state: ReviewState): MealPlan {
  return { slots: [], shoppingList: [], warnings: [], excluded: [], seed: state.seed, plannerVersion: 0 }
}

// --- Rows -----------------------------------------------------------------------------------------------------

export type RowAction =
  /** Pin this proposal (it stays through Shuffle). One toggle: selected when locked, pressing it again unpins. */
  | 'lock'
  /** Another recipe for this slot. */
  | 'swap'
  /** Keep the meal that is already here (undo Replace). */
  | 'keep'
  /** Let the plan replace the meal that is already here. */
  | 'replace'
  /** Leave the slot empty (a night out), and undo it. */
  | 'skip'
  | 'unskip'

export const ACTION_LABELS: Readonly<Record<RowAction, string>> = {
  lock: 'Lock',
  swap: 'Swap',
  keep: 'Keep my meal',
  replace: 'Replace',
  skip: 'Leave empty',
  unskip: 'Plan it',
}

/** Screen reader label of a row button: "Swap Tue 8 dinner, Pasta". */
/** The slot as a screen reader says it: the household's own name when it renamed the category, else the meal key ("dinner"). */
const spokenSlot = (row: Pick<PlanRow, 'slot'> & { slotText?: string }): string =>
  row.slotText && row.slotText.toLowerCase() !== SLOT_LABELS[row.slot].toLowerCase() ? row.slotText : row.slot

export function actionA11yLabel(row: Pick<PlanRow, 'day' | 'slot' | 'title'> & { slotText?: string }, action: RowAction): string {
  return `${ACTION_LABELS[action]} ${row.day} ${spokenSlot(row)}${row.title ? `, ${row.title}` : ''}`
}

/** What VoiceOver reads for a whole row: "Tue 8 dinner: Pasta, locked. You have 3 of 5 ingredients." */
export function rowA11ySummary(row: PlanRow): string {
  const what =
    row.status === 'kept'
      ? `${row.title}, already planned`
      : row.status === 'skipped'
        ? 'left empty'
        : row.title ?? 'nothing planned'
  const extra = [row.status === 'past' ? 'past, not planned' : null, row.byAi ? 'changed by AI' : null, row.locked && row.status !== 'kept' ? 'locked' : null, row.replacesTitle ? `replaces ${row.replacesTitle}` : null]
  const summary = [`${row.day} ${spokenSlot(row)}: ${what}`, ...extra.filter(Boolean)].join(', ')
  // A kept or skipped row's reason says what `what` says already.
  const said = row.status === 'proposal' || row.status === 'replacing' || row.status === 'empty' ? row.reasons : []
  return said.length > 0 ? `${summary}. ${said.join(' ')}` : summary
}

export type RowStatus = 'proposal' | 'replacing' | 'kept' | 'empty' | 'skipped' | 'past'

export interface PlanRow {
  key: SlotKey
  date: string
  slot: PlanSlot
  /** `Tue 8`. */
  day: string
  /** `Dinner`. */
  slotText: string
  status: RowStatus
  /** The proposed recipe, or the meal that stays. Null for an empty or skipped slot. */
  title: string | null
  /** The meal a proposal would replace. */
  replacesTitle: string | null
  /** Why this dish, one line each: the sentences of the suggestions and what is to buy, or why the slot is empty. */
  reasons: string[]
  locked: boolean
  /** The row says "Changed by AI". */
  byAi?: true
  actions: RowAction[]
  /** Buttons in `actions` that are shown but cannot be pressed now (Swap and Leave empty while locked), so focus stays put. */
  disabled: RowAction[]
}

/** "Ingredients not known." when the family has food rules and they had nothing to look at in the recipe. */
export const notKnownNote = (state: ReviewState, data: ReviewData, recipeId: string): string | null =>
  notKnownText({ ingredientsKnown: data.ingredientsKnown?.(recipeId) ?? true }, hasFoodRules(constraintsOf(state, data)))

/** The words under the rows between two drawings. Make one with `keepRowWords` and leave it to the functions here. */
export interface KeptRowWords {
  /** What all the words were worked out from. Other data empties `words`. */
  basis: readonly unknown[]
  words: Map<string, { recipe: PlannerRecipe; words: RowWords | null }>
  /** The words a slot had last, for as long as new ones are not ready. */
  last: Map<SlotKey, { recipeId: string; words: RowWords | null }>
}

export const keepRowWords = (): KeptRowWords => ({ basis: [], words: new Map(), last: new Map() })

/** More words than this start anew: every Shuffle brings other dishes. */
const MAX_KEPT_WORDS = 500

const basisOf = (state: ReviewState, data: ReviewData): readonly unknown[] => [
  data.pantry,
  data.staples,
  data.today ?? null,
  data.history !== undefined,
  JSON.stringify([constraintsOf(state, data), data.preferredCuisines ?? []]),
]
const sameBasis = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((x, i) => x === b[i])

/** The entries of the plan that show a proposal: not a meal that stays, and not an empty slot. */
const proposals = (state: ReviewState, data: ReviewData): PlannedSlot[] =>
  (state.plan?.slots ?? []).filter((s) => {
    const key = slotKey(s.date, s.slot)
    return s.source === 'planned' && !!s.recipeId && (!data.existing.has(key) || !!state.opened[key])
  })

const repeatsText = (entry: PlannedSlot) => entry.reasons.find((r) => r.code === 'repeat_fallback')?.text

/** What the words of one dish depend on besides the basis and the recipe. */
function wordsKey(entry: PlannedSlot, data: ReviewData): string {
  const use = data.history?.get(entry.recipeId!)
  return JSON.stringify([entry.date, entry.slot, entry.recipeId, repeatsText(entry) ?? '', use ? [use.lastDate, use.count, use.upcoming] : null])
}

function rowFacts(state: ReviewState, data: ReviewData, entry: PlannedSlot, recipe: PlannerRecipe): RowFacts {
  return {
    recipe,
    date: entry.date,
    slot: entry.slot,
    today: data.today ?? entry.date,
    pantry: data.pantry,
    staples: data.staples,
    use: data.history?.get(recipe.id),
    historyKnown: data.history !== undefined,
    constraints: constraintsOf(state, data),
    cuisines: data.preferredCuisines,
    repeats: repeatsText(entry),
  }
}

/**
 * Works out the words that are not kept yet, one small step at a time, into `kept`. Each row's words are kept as soon as
 * they are there, so a calculation that is dropped is not lost. Null words: the planner's own reasons are shown.
 */
export function* rowWordsSteps(state: ReviewState, data: ReviewData, kept: KeptRowWords): Generator<undefined, void> {
  const basis = basisOf(state, data)
  if (!sameBasis(kept.basis, basis) || kept.words.size > MAX_KEPT_WORDS) {
    kept.basis = basis
    kept.words = new Map()
  }
  const { words: known } = kept
  const recipes = new Map(data.recipes.map((r) => [r.id, r]))
  const cache = data.ideaCache?.row ?? createSuggestCache()
  for (const entry of proposals(state, data)) {
    const recipe = recipes.get(entry.recipeId!)
    if (!recipe) continue
    const key = wordsKey(entry, data)
    const had = known.get(key)
    let words = had?.words ?? null
    if (had?.recipe !== recipe) {
      try {
        words = yield* rowWordSteps(rowFacts(state, data, entry, recipe), cache)
      } catch {
        // Words that never come would hold Apply back for good.
        words = null
      }
      known.set(key, { recipe, words })
      yield
    }
    kept.last.set(slotKey(entry.date, entry.slot), { recipeId: recipe.id, words })
  }
}

/**
 * The rows with the words that are kept, without working out any: safe while drawing. `waiting`: words are missing, so
 * `rowWordsSteps` has something to do. Until then a row shows the words it had last. `incomplete`: a row had none.
 */
export function keptRows(state: ReviewState, data: ReviewData, kept: KeptRowWords): { rows: PlanRow[]; waiting: boolean; incomplete: boolean } {
  const fresh = sameBasis(kept.basis, basisOf(state, data))
  const recipes = new Map(data.recipes.map((r) => [r.id, r]))
  let waiting = false
  let incomplete = false
  const rows = rowsWith(state, data, (entry) => {
    const recipe = recipes.get(entry.recipeId!)
    if (!recipe) return null
    const found = fresh ? kept.words.get(wordsKey(entry, data)) : undefined
    if (found?.recipe === recipe) return found.words
    waiting = true
    const last = kept.last.get(slotKey(entry.date, entry.slot))
    if (last?.recipeId === recipe.id) return last.words
    incomplete = true
    return null
  })
  return { rows, waiting, incomplete }
}

/** One row per slot of the working plan, in plan order, with all their words. The sheet uses `keptRows`, which never stops the screen. */
export function buildRows(state: ReviewState, data: ReviewData): PlanRow[] {
  const kept = data.rowWords ?? keepRowWords()
  const steps = rowWordsSteps(state, data, kept)
  while (!steps.next().done);
  return keptRows(state, data, kept).rows
}

function rowsWith(state: ReviewState, data: ReviewData, wordsOf: (entry: PlannedSlot) => RowWords | null): PlanRow[] {
  const titles = new Map(data.recipes.map((r) => [r.id, r.title]))
  const plan = state.plan
  if (!plan) return []
  const past: PlanRow[] = slotRefs({ ...state.options, slots: plannedSlots(state.options, data) })
    .filter((r) => isPastDate(r.date, state.options, data.today))
    .map((r) => {
      const key = slotKey(r.date, r.slot)
      return {
        key,
        date: r.date,
        slot: r.slot,
        day: dayLabel(r.date),
        slotText: slotLabel(r.slot, data.categoryNames),
        status: 'past' as const,
        title: data.existing.get(key)?.title ?? null,
        replacesTitle: null,
        reasons: [],
        locked: false,
        actions: [],
        disabled: [],
      }
    })
  const lines = planLines()
  const planned = plan.slots.map((entry): PlanRow => {
    const key = slotKey(entry.date, entry.slot)
    const existing = data.existing.get(key) ?? null
    const base = { key, date: entry.date, slot: entry.slot, day: dayLabel(entry.date), slotText: slotLabel(entry.slot, data.categoryNames) }
    if (existing && !state.opened[key]) {
      for (const id of linkedOf(existing)) lines.dish(id)
      return {
        ...base,
        status: 'kept',
        title: existing.title,
        replacesTitle: null,
        reasons: ['Already planned'],
        locked: true,
        actions: ['replace'],
        disabled: [],
      }
    }
    const proposal = entry.source === 'planned' && entry.recipeId ? entry : null
    if (!proposal) {
      const skipped = !!state.skipped[key]
      return {
        ...base,
        status: skipped ? 'skipped' : 'empty',
        title: null,
        replacesTitle: null,
        reasons: skipped ? ['Left empty'] : entry.reasons.map((r) => r.text),
        locked: false,
        actions: existing ? ['keep'] : [skipped ? 'unskip' : 'skip'],
        disabled: [],
      }
    }
    const words = wordsOf(proposal)
    // Without words the engine says nothing about the dish: the planner's own reasons, as before.
    const why = words ? lines.of(proposal.recipeId!, words) : proposal.reasons.map((r) => r.text)
    const notKnown = notKnownNote(state, data, proposal.recipeId!)
    const reasons = notKnown ? [notKnown, ...why] : why
    lines.dish(proposal.recipeId!)
    const locked = !!state.pinned[key]
    const same = existing && existing.recipeId === proposal.recipeId
    // Lock is one toggle; Swap and Leave empty stay in place but cannot be pressed while locked.
    const actions: RowAction[] = ['lock', 'swap']
    if (existing) actions.push('keep')
    else actions.push('skip')
    const disabled: RowAction[] = locked ? actions.filter((a) => a === 'swap' || a === 'skip') : []
    return {
      ...base,
      status: existing ? 'replacing' : 'proposal',
      title: titles.get(proposal.recipeId!) ?? existing?.title ?? 'Recipe',
      replacesTitle: existing && !same ? existing.title : null,
      reasons,
      locked,
      ...(key in state.ai ? { byAi: true as const } : {}),
      actions,
      disabled,
    }
  })
  return [...past, ...planned]
}

/** Rows grouped by day, in plan order, for the preview. */
export function groupRows(rows: readonly PlanRow[]): { date: string; day: string; rows: PlanRow[] }[] {
  const groups: { date: string; day: string; rows: PlanRow[] }[] = []
  for (const row of rows) {
    const last = groups[groups.length - 1]
    if (last && last.date === row.date) last.rows.push(row)
    else groups.push({ date: row.date, day: row.day, rows: [row] })
  }
  return groups
}

/** Recipes the constraints removed, one line each, for "Left out". Capped. */
export function excludedLines(plan: MealPlan | null, recipes: readonly PlannerRecipe[], max = 5): { lines: string[]; more: number } {
  if (!plan) return { lines: [], more: 0 }
  const titles = new Map(recipes.map((r) => [r.id, r.title]))
  const all = plan.excluded.map((e) => `${titles.get(e.recipeId) ?? 'Recipe'}: ${e.reason}`)
  return { lines: all.slice(0, max), more: Math.max(0, all.length - max) }
}

// --- Assembling what is applied -------------------------------------------------------------------------------

/**
 * The plan to hand to applyMealPlan, from the working plan and the user's
 * decisions: existing meals that stay are `locked` (so `includeLocked`
 * groceries can see them), skipped slots are `empty`, everything else keeps
 * the planner's entry (a pinned proposal stays `planned`, so it is written).
 */
export function assemblePlan(state: ReviewState, data: ReviewData): MealPlan | null {
  const plan = state.plan
  if (!plan) return null
  const slots = plan.slots.map((entry): PlannedSlot => {
    const key = slotKey(entry.date, entry.slot)
    const existing = data.existing.get(key)
    if (existing && !state.opened[key]) {
      return { date: entry.date, slot: entry.slot, recipeId: existing.recipeId, source: 'locked', reasons: [{ code: 'locked', text: 'Already planned' }] }
    }
    if (state.skipped[key] && !existing) {
      return { date: entry.date, slot: entry.slot, recipeId: null, source: 'empty', reasons: [] }
    }
    return entry
  })
  return { ...plan, slots }
}

/** Slots the plan may overwrite: the existing meals the user opened, whose slot got a proposal. */
export function replaceSlots(state: ReviewState, plan: MealPlan, data: ReviewData): SlotRef[] {
  return plan.slots
    .filter((s) => s.source === 'planned' && s.recipeId && data.existing.has(slotKey(s.date, s.slot)) && state.opened[slotKey(s.date, s.slot)])
    .map((s) => ({ date: s.date, slot: s.slot }))
}

/** The food rules of this visit, for `rulesToApply`. */
export function visitFood({ options: o }: ReviewState, data: Pick<ReviewData, 'food'>): VisitFood {
  return {
    includeTags: o.diet,
    excludeTags: o.excludeTags,
    excludeIngredients: o.excludeIngredients,
    known: { includeTags: data.food?.includeTags ?? o.diet, excludeTags: data.food?.excludeTags ?? o.excludeTags },
  }
}

/** Options for applyMealPlan from the sheet's state (everything but `repos`). */
export function buildApplyOptions(state: ReviewState, plan: MealPlan, data: ReviewData): Omit<ApplyOptions, 'repos'> {
  const o = state.options
  const replace = replaceSlots(state, plan, data)
  return {
    calendar: o.calendar,
    ...(o.groceries && o.listId
      ? {
          groceries: {
            listId: o.listId,
            householdSize: data.householdSize,
            includeLocked: o.includeExisting,
            includeUnchanged: o.includeExisting,
          },
        }
      : {}),
    ...(replace.length > 0 ? { replace } : {}),
    food: visitFood(state, data),
  }
}

/** True when applying would do nothing: no proposal to write. */
export function hasProposals(plan: MealPlan | null): boolean {
  return !!plan?.slots.some((s) => s.source === 'planned' && s.recipeId)
}

/** How many slots would be written (a proposal into a slot that holds another meal counts when opened). */
export function proposalCount(state: ReviewState, data: ReviewData): number {
  return proposals(state, data).length
}

// --- Shopping summary ----------------------------------------------------------------------------------------------

export interface ShoppingPreview {
  /** The list lines that would be added ("2 cups flour"). */
  additions: string[]
  /** One line per ingredient already on the list: "Flour: need 3 cups flour, list says 2 cups flour". */
  shortfalls: string[]
  /** Lines of recipes that name no ingredient, as "Salad: !!!". */
  unparseable: string[]
  /** Section headings left out, as "Salad: For the dressing:". */
  headings: string[]
  /** Ingredients a staple covers. */
  stapleCount: number
  /** Set when the chosen list cannot take groceries. */
  error: string | null
}

export const emptyPreview = (error: string | null = null): ShoppingPreview => ({
  additions: [],
  shortfalls: [],
  unparseable: [],
  headings: [],
  stapleCount: 0,
  error,
})

/** "Flour: need 3 cups flour, list says 2 cups flour". Nothing is topped up; this is only said. */
export function shortfallText(skip: { name: string; needed?: readonly string[]; existing?: readonly string[] }): string {
  const need = skip.needed?.length ? skip.needed.join(' + ') : 'some'
  const have = skip.existing?.length ? skip.existing.join(' + ') : 'it'
  return `${skip.name}: need ${need}, list says ${have}`
}

/**
 * What the Apply would add to the shopping list, with the same selection of
 * meals as applyMealPlan: the proposals that create or change a meal, plus,
 * when `includeExisting` is on, the meals already in place and the locked ones.
 */
export function shoppingPreview(
  state: ReviewState,
  data: ReviewData,
  list: { id?: string; list_type?: string | null } | null,
  items: readonly { text: string; checked: boolean }[]
): ShoppingPreview {
  const plan = assemblePlan(state, data)
  if (!plan) return emptyPreview()
  if (!list) return emptyPreview('Choose a shopping list.')
  if (!isShoppingList(list)) return emptyPreview('Groceries can only go on a shopping list.')
  const recipes = new Map(data.recipes.map((r) => [r.id, r]))
  const titles = new Map(data.recipes.map((r) => [r.id, r.title]))
  const meals: { recipe: PlannerRecipe; date: string }[] = []
  const buy = (date: string, ids: readonly string[]) => {
    for (const id of ids) {
      const recipe = recipes.get(id)
      if (recipe) meals.push({ recipe, date })
    }
  }
  for (const s of plan.slots) {
    const existing = data.existing.get(slotKey(s.date, s.slot))
    if (s.source === 'planned' && s.recipeId) {
      const unchanged = !!existing && existing.recipeId === s.recipeId
      // A meal already in place buys every linked dish, its extra dishes too (as applyMealPlan does).
      if (!unchanged) buy(s.date, [s.recipeId])
      else if (state.options.includeExisting) buy(s.date, linkedOf(existing))
    } else if (s.source === 'locked' && state.options.includeExisting) {
      buy(s.date, existing ? linkedOf(existing) : s.recipeId ? [s.recipeId] : [])
    }
  }
  const result: GroceryResult = groceryAdditions({
    meals,
    pantry: data.pantry,
    staples: data.staples,
    householdSize: data.householdSize,
    list,
    items,
    parseCache: data.parseCache,
  })
  if (!result.ok) return emptyPreview(result.error.message)
  const title = (id: string) => titles.get(id) ?? 'Recipe'
  return {
    additions: result.lines,
    shortfalls: result.skipped.filter((x) => x.reason === 'on_list').map(shortfallText),
    unparseable: result.unparseable.map((u) => `${title(u.recipeId)}: ${u.line}`),
    headings: result.headings.map((h) => `${title(h.recipeId)}: ${h.line}`),
    stapleCount: result.skipped.filter((x) => x.reason === 'staple').length,
    error: null,
  }
}

// --- Result summary ---------------------------------------------------------------------------------------------------

const SKIP_TEXT: Readonly<Record<SkipReason, string>> = {
  locked: 'kept, already planned',
  empty: 'nothing to plan',
  existing_meal: 'kept your meal',
  recipe_missing: 'recipe no longer exists',
  unsuitable: 'not added, does not fit your food settings any more',
  other_meal: 'not added, is a recipe for another meal now',
  unchecked: 'not added, could not be checked against your food settings',
}

export const skipReasonText = (reason: SkipReason | undefined): string => (reason ? SKIP_TEXT[reason] : 'skipped')

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export interface ResultLines {
  /** "2 meals added, 1 replaced, 1 unchanged". */
  headline: string
  /** Calendar events, when any changed. */
  events: string | null
  /** "4 items added to Groceries". */
  groceries: string | null
  /** "Tue 8 dinner: Pasta replaced Soup". */
  replaced: string[]
  /** "Wed 9 dinner: kept your meal (Chili)". Locked and empty slots are not listed: nobody asked for them. */
  skipped: string[]
  /** Shortfalls, unparseable lines and headings, one line each, for the same wording as the preview. */
  notes: string[]
}

/** The text of the result screen, from the summary applyMealPlan returned. */
export function formatSummary(
  summary: ApplySummary,
  listName?: string | null,
  categoryNames?: Readonly<Partial<Record<PlanSlot, string>>>
): ResultLines {
  const m = summary.meals
  const parts = [`${plural(m.created, 'meal')} added`]
  if (m.replaced) parts.push(`${m.replaced} replaced`)
  if (m.unchanged) parts.push(`${m.unchanged} unchanged`)
  const ev = summary.events
  const evParts = [ev.created && `${plural(ev.created, 'event')} added`, ev.updated && `${ev.updated} updated`].filter(Boolean)
  const g = summary.groceries
  const title = (s: AppliedSlot) => s.title ?? 'meal'
  return {
    headline: parts.join(', '),
    events: evParts.length ? `Calendar: ${evParts.join(', ')}` : null,
    groceries: g ? `${plural(g.added.length, 'item')} added to ${listName ?? 'your list'}` : null,
    replaced: summary.slots
      .filter((s) => s.status === 'replaced')
      .map((s) => `${slotName(s.date, s.slot, categoryNames)}: ${title(s)} replaced ${s.previousTitle ?? 'a meal'}`),
    skipped: summary.skipped
      .filter((s) => s.reason !== 'locked' && s.reason !== 'empty')
      .map((s) => `${slotName(s.date, s.slot, categoryNames)}: ${skipReasonText(s.reason)}${s.title ? ` (${s.title})` : ''}`),
    notes: g ? [...g.shortfalls.map(shortfallText), ...g.unparseable.map((u) => `Not an ingredient: ${u.line}`)] : [],
  }
}

/** Header text for the week, "Dec 7 - Dec 13". */
export function weekText(startDate: string): string {
  return `${shortDateLabel(startDate)} - ${shortDateLabel(weekEnd(startDate))}`
}
