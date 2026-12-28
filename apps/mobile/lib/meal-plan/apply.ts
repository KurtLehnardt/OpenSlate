/**
 * Apply a meal plan (meal planning P6, issue #79): write a `MealPlan` from
 * `planMeals` to the local database in ONE transaction.
 *
 * In that one `repos.tx`:
 *   1. every planned slot becomes a meals row (`meals.upsertSlot`);
 *   2. when `calendar` is on, each applied meal gets its linked calendar event
 *      (`events.upsertForMeal`);
 *   3. when `groceries` is given, the ingredients still to buy are added to the
 *      chosen shopping list as list items (`groceryAdditions`, lib/meal-plan/grocery.ts).
 * Anything that throws rolls ALL of it back (meals, events and list items), and
 * the error is rethrown. Nothing is written for an expected problem (a list
 * that is not a shopping list, an invalid plan): those come back as a typed
 * `{ ok: false, error }` before the first write.
 *
 * What is never overwritten
 *   - A slot the plan marks `locked` (`source: 'locked'`) or `empty` is not
 *     touched. The planner already treats those as "leave alone".
 *   - A meal already in the slot that is not the planned recipe is the user's:
 *     it is kept and reported as skipped (`existing_meal`), unless `replace`
 *     allows it (`replace: true` for every slot, or a list of slots), or it is
 *     what the `previous` plan put there (an edit of a plan applied before).
 *     The schema has no column that says who wrote a meal, so "ours" can only
 *     be told from `previous`; no seed or planner version is stored (the issue
 *     does not ask for it, and meals has no column for it).
 *   - An existing meal with the same recipe is `unchanged`: not written, and its
 *     title (which the user may have edited) is left alone. The same recipe
 *     means the meal's first dish; its extra dishes do not matter (meal planner
 *     depth, docs/specs/meal-planner-depth.md section 9).
 *   - A replaced meal gets the planned recipe as its only dish: `upsertSlot`
 *     clears its extra dishes and keeps its members.
 *   - A repeating meal (meal_series, P6) counts as a meal in each slot it falls
 *     on. A slot that holds only repeats, the oldest of which has the planned
 *     recipe as its first linked dish, is `unchanged`. Any other repeat is the
 *     user's (`existing_meal`) unless `replace` allows it; a replace adds the
 *     day to the repeat's skipped days (meal_series.skipDay), in this
 *     transaction, and writes the meal. A plan that follows its own earlier
 *     meal (`previous`) writes the meal and leaves the repeats as they are.
 *   - Applying never deletes a meal, an event or a list item.
 *
 * What is never written: a dish that the family's food settings, as they are
 * stored at that moment, leave out, or that is for another meal by now. The plan
 * was made from what was known when the sheet was drawn, so each stored recipe is
 * checked once more, in this transaction, before its slot is written
 * (lib/recipe-ideas/food-check.ts, as "Plan it" does). The slot is skipped with
 * its reason. When the check cannot be made the dish is not written either.
 *
 * Idempotent: applying the same plan again changes nothing. Meals are
 * `unchanged`; `events.upsertForMeal` keeps an existing event (it only follows
 * the title); grocery lines are added only for meals that were created or
 * changed by THIS call (`groceries.includeUnchanged` opts in to the rest), and
 * even then `groceryAdditions` leaves out whatever an unchecked item of the list
 * already covers. Applying an edited plan therefore only changes what changed.
 *
 * Time zone: calendar times are the household's wall clock. The household's
 * `timezone` and `settings` are read inside the transaction and passed to
 * `mealCalendarEvent` (lib/meal-plan/calendar.ts), which validates every slot
 * (meal type, real date, time inside a DST gap resolved forward) before the first
 * write; `events.upsertForMeal` uses the same rules to write the event.
 *
 * Events on the change bus: the repositories emit as they write (the bus
 * coalesces them into one flush per tick, and a flush after a rollback is only a
 * harmless refetch). After the commit this emits each changed table once more,
 * so a listener that refetches then is certain to see the committed rows.
 */
import { ingredientsToText } from '../recipe-form'
import { createSuggestCache, PLAN_SLOTS, type FoodConstraints, type MealPlan, type PlannerPantryItem, type PlannerRecipe, type PlanSlot } from '@skylite/shared'
import { emit } from '../db/bus'
import { effectiveStaples, resolveMealPlanSettings } from './settings'
import type { Repos } from '../db/repos/types'
import type { EventRecord, ListItemRecord, MealRecord, MealSeriesRecord, RecipeRecord } from '../db/rows'
import {
  groceryAdditions,
  type GroceryAddition,
  type GroceryError,
  type GroceryHeading,
  type GrocerySkip,
  type GroceryUnparseable,
} from './grocery'
import { mealCalendarEvent, type HouseholdSettings } from './calendar'
import { linkedRecipeIds } from '../meal-dishes'
import { seriesOccurrences } from '../meal-series'
import { isFavorite } from '../recipe-ideas/favorite'
import { checkRecipe, storedFoodRules, type Refusal } from '../recipe-ideas/food-check'

/** A slot of the plan: `YYYY-MM-DD` plus meal slot. */
export interface SlotRef {
  date: string
  slot: PlanSlot
}

export interface ApplyOptions {
  /** The repositories. The whole apply runs in `repos.tx` (a savepoint when already inside one). */
  repos: Repos
  /** Create or update the linked calendar event of each applied meal. Default true. */
  calendar?: boolean
  /** Add the ingredients still to buy to this shopping list. Omit to leave groceries alone. */
  groceries?: {
    /** The target list. It must be a shopping list of the household, else the typed grocery error comes back and nothing is written. */
    listId: string
    /** People to feed; quantities scale by householdSize / servings (recipes carry no servings locally, so they are used as written). */
    householdSize?: number | null
    /**
     * Also buy for meals that were already in place (unchanged), every linked
     * dish of each (the extra dishes too). Default false: only meals created or
     * changed by this call.
     */
    includeUnchanged?: boolean
    /**
     * Also buy for the plan's `locked` slots (meals already planned or locked
     * by the user, whose recipe is known). Default false, like `planMeals`, whose
     * own shopping list leaves already planned slots out. #80: pass true when the
     * user wants the whole week's groceries and not only the new proposals.
     * A locked slot that holds a meal buys every linked dish of that meal, its
     * extra dishes too: the same set "Add week to shopping list" buys.
     */
    includeLocked?: boolean
  }
  /**
   * Let the plan overwrite meals the user entered: true for every slot, or the
   * slots to overwrite (the review sheet passes the ones the user unlocked).
   * Default: never.
   */
  replace?: boolean | readonly SlotRef[]
  /**
   * The plan applied earlier. A slot whose meal still has the recipe that plan
   * put there is ours and follows an edit; any other meal in a slot is the user's.
   */
  previous?: MealPlan | null
  /** The food rules of the visit to Plan my week, on top of the stored ones. Omit to use the stored ones alone. */
  food?: VisitFood
}

/** A visit can add foods to leave out, and it can change the diet and the tags for its time. */
export interface VisitFood {
  includeTags: readonly string[]
  excludeTags: readonly string[]
  excludeIngredients: readonly string[]
  /** The stored diet and tags that the visit knew. One that was stored since counts as well: nobody there could turn it off. */
  known: { includeTags: readonly string[]; excludeTags: readonly string[] }
}

/** The rules a dish is held against when it is written: allergies, diets and foods to leave out always from the stored settings. */
export function rulesToApply(settings: unknown, visit: VisitFood | undefined): FoodConstraints {
  const stored = storedFoodRules(settings)
  if (!visit) return stored
  const since = (now: readonly string[], known: readonly string[]) => now.filter((tag) => !known.includes(tag))
  return {
    dietaryRestrictions: stored.dietaryRestrictions,
    excludeIngredients: [...stored.excludeIngredients, ...visit.excludeIngredients],
    includeTags: [...visit.includeTags, ...since(stored.includeTags, visit.known.includeTags)],
    excludeTags: [...visit.excludeTags, ...since(stored.excludeTags, visit.known.excludeTags)],
  }
}

export type ApplyErrorCode = 'household_missing' | 'invalid_plan' | GroceryError['code']

export interface ApplyError {
  code: ApplyErrorCode
  message: string
  /** The type of the list, for list_not_shopping. */
  listType?: string | null
}

export type SkipReason =
  /** The plan keeps this slot as it is (a meal planned before, locked by the user). */
  | 'locked'
  /** The planner found nothing for the slot, or a night out was chosen on purpose. */
  | 'empty'
  /** A meal the user entered is in the slot and `replace` does not allow overwriting it. */
  | 'existing_meal'
  /** The recipe of the slot no longer exists. */
  | 'recipe_missing'
  /** The food settings leave the recipe out, it is for another meal now, or it could not be checked. */
  | Refusal

export type SlotStatus = 'created' | 'replaced' | 'unchanged' | 'skipped'

export interface AppliedSlot extends SlotRef {
  status: SlotStatus
  /** Present unless the slot was skipped for a reason other than existing_meal. */
  mealId?: string
  recipeId: string | null
  /** The meal's title after the apply (for a kept meal, the user's; for a dish that was refused, the dish's). */
  title?: string
  /** For a replaced slot: the recipe and the title the meal had before (recipe null for a meal typed in by hand). */
  previousRecipeId?: string | null
  previousTitle?: string
  reason?: SkipReason
}

export type EventStatus = 'created' | 'updated' | 'unchanged'

export interface ApplySummary {
  plannerVersion: number
  seed: number | string
  /** One entry per slot of the plan, in plan order. */
  slots: AppliedSlot[]
  meals: { created: number; replaced: number; unchanged: number; skipped: number }
  /** The skipped slots with their reasons, for the review sheet. */
  skipped: AppliedSlot[]
  /** Counts of calendar events. All zero when `calendar` is off. */
  events: { created: number; updated: number; unchanged: number }
  /** Null when `groceries` was not asked for. */
  groceries: null | {
    listId: string
    /** The items written to the list (rows), in order. */
    added: ListItemRecord[]
    /** Ingredients left out because a staple or an unchecked list item covers them. */
    skipped: GrocerySkip[]
    /** The skips with reason on_list: what the list says vs what the meals need, so a shortfall can be shown. Nothing is topped up. */
    shortfalls: GrocerySkip[]
    unparseable: GroceryUnparseable[]
    headings: GroceryHeading[]
    /** The planned plan's own additions (text, key, recipes), as returned by groceryAdditions. */
    additions: GroceryAddition[]
  }
}

export type ApplyResult = { ok: true; summary: ApplySummary } | { ok: false; error: ApplyError }

const slotKey = (date: string, slot: string) => `${date}\u0000${slot}`

/** The recipe row as the planner and the grocery helper read it. Recipes carry no servings locally. */
export function toPlannerRecipe(r: Pick<RecipeRecord, 'id' | 'title' | 'ingredients' | 'tags'>): PlannerRecipe {
  const stored = Array.isArray(r.ingredients) ? r.ingredients : []
  const lines = stored.flatMap((entry) => {
    if (typeof entry === 'string') return [entry]
    if (entry && typeof entry === 'object') {
      const { item, quantity, unit } = entry as { item?: unknown; quantity?: unknown; unit?: unknown }
      if (typeof item !== 'string') return []
      return ingredientsToText([
        { item, quantity: typeof quantity === 'string' ? quantity : '', unit: typeof unit === 'string' ? unit : '' },
      ]).split('\n')
    }
    return []
  })
  const tags = Array.isArray(r.tags) ? r.tags : []
  return { id: r.id, title: r.title, ingredients: lines, tags, ...(isFavorite(tags) ? { favorite: true } : {}) }
}

/** The ingredient entries of a recipe that `toPlannerRecipe` cannot read: neither text nor something with a named item. */
export function unreadableEntries(ingredients: unknown): number {
  const stored = Array.isArray(ingredients) ? ingredients : []
  return stored.filter((entry) => typeof entry !== 'string' && typeof (entry as { item?: unknown } | null)?.item !== 'string').length
}

/** Thrown inside the transaction for an expected problem: rolls back, then is returned as `{ ok: false }`. */
class Rejected extends Error {
  constructor(readonly error: ApplyError) {
    super(error.message)
  }
}

export async function applyMealPlan(plan: MealPlan, options: ApplyOptions): Promise<ApplyResult> {
  const { repos } = options
  const touched = new Set<string>()
  try {
    const summary = await repos.tx((r) => applyInTx(r, plan, options, touched))
    for (const table of touched) emit(table)
    return { ok: true, summary }
  } catch (err) {
    if (err instanceof Rejected) return { ok: false, error: err.error }
    throw err
  }
}

async function applyInTx(r: Repos, plan: MealPlan, options: ApplyOptions, touched: Set<string>): Promise<ApplySummary> {
  const reject = (code: ApplyErrorCode, message: string): never => {
    throw new Rejected({ code, message })
  }

  const household = await r.households.get()
  if (!household) return reject('household_missing', 'There is no household to plan meals for.')
  const householdId = household.id

  // --- Validate everything before the first write -------------------------------------------------
  const seen = new Set<string>()
  for (const s of plan.slots) {
    const key = slotKey(s.date, s.slot)
    if (seen.has(key)) return reject('invalid_plan', `The plan has two entries for ${s.slot} on ${s.date}.`)
    seen.add(key)
  }

  const wantGroceries = options.groceries
  let list: Awaited<ReturnType<Repos['lists']['get']>> = null
  if (wantGroceries) {
    const found = await r.lists.get(wantGroceries.listId)
    list = found && found.household_id === householdId ? found : null
    // The typed error comes from the grocery helper, which owns the rule.
    const check = groceryAdditions({ meals: [], pantry: [], list, items: [] })
    if (!check.ok) throw new Rejected(check.error)
  }

  // Replace slots must be real: a date such as 2026-12-7 would silently match nothing.
  if (Array.isArray(options.replace)) {
    for (const x of options.replace) {
      if (!x || typeof x.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x.date) || !(PLAN_SLOTS as readonly string[]).includes(x.slot)) {
        return reject('invalid_plan', `replace has an entry that is not a YYYY-MM-DD date and a meal slot: ${JSON.stringify(x)}.`)
      }
    }
  }

  const wantLocked = wantGroceries?.includeLocked === true
  const recipeIds = [
    ...new Set(
      plan.slots.flatMap((s) => ((s.source === 'planned' || (wantLocked && s.source === 'locked')) && s.recipeId ? [s.recipeId] : []))
    ),
  ]
  const recipes = new Map((await r.recipes.getMany(recipeIds)).map((x) => [x.id, x]))

  // A slot that would be written, checked for date, meal type and time zone now (throws on a bad slot).
  for (const s of plan.slots) {
    if (s.source !== 'planned' || !s.recipeId) continue
    const recipe = recipes.get(s.recipeId)
    if (!recipe) continue
    try {
      mealCalendarEvent({ date: s.date, meal_type: s.slot, title: recipe.title }, household.settings as HouseholdSettings, household.timezone)
    } catch (err) {
      return reject('invalid_plan', err instanceof Error ? err.message : String(err))
    }
  }

  // --- Meals --------------------------------------------------------------------------------------
  const dates = plan.slots.map((s) => s.date).sort()
  const existing = new Map<string, MealRecord>()
  /** The repeating meals that fall in each slot (P6), oldest first; a skipped day has none. */
  const repeating = new Map<string, MealSeriesRecord[]>()
  if (dates.length > 0) {
    const [from, to] = [dates[0], dates[dates.length - 1]]
    for (const m of await r.meals.listRange(householdId, from, to)) {
      existing.set(slotKey(m.date, m.meal_type), m)
    }
    for (const o of seriesOccurrences(await r.mealSeries.listRange(householdId, from, to), from, to)) {
      const key = slotKey(o.date, o.series.meal_type)
      repeating.set(key, [...(repeating.get(key) ?? []), o.series])
    }
  }
  /** Every linked dish of a slot: its meal's, then each repeat's (design section 9). */
  const slotRecipeIds = (key: string): string[] => {
    const meal = existing.get(key)
    return [...(meal ? linkedRecipeIds(meal) : []), ...(repeating.get(key) ?? []).flatMap((s) => linkedRecipeIds(s))]
  }
  // Only what the planner PLANNED is ours. A locked slot of the previous plan is a meal the user
  // (or an earlier plan) had before, so it is never treated as written by this feature.
  const previousRecipe = new Map<string, string | null>(
    (options.previous?.slots ?? []).filter((s) => s.source === 'planned').map((s) => [slotKey(s.date, s.slot), s.recipeId])
  )
  const replaceAll = options.replace === true
  const replaceSlots = new Set(Array.isArray(options.replace) ? options.replace.map((x) => slotKey(x.date, x.slot)) : [])

  const food = rulesToApply(household.settings, options.food)
  const checked = createSuggestCache()

  const slots: AppliedSlot[] = []
  /** The meals this call created or changed, and the ones that were already right. */
  const changed: { meal: MealRecord; recipe: RecipeRecord }[] = []
  const unchanged: { meal: MealRecord; recipe: RecipeRecord }[] = []
  /** Slots left as they are because a repeat already plans the recipe there (no meals row, so no event). */
  const unchangedRepeats: string[] = []

  for (const s of plan.slots) {
    const key = slotKey(s.date, s.slot)
    const base = { date: s.date, slot: s.slot, recipeId: s.recipeId }
    if (s.source === 'locked') {
      slots.push({ ...base, status: 'skipped', reason: 'locked' })
      continue
    }
    if (s.source !== 'planned' || !s.recipeId) {
      slots.push({ ...base, status: 'skipped', reason: 'empty' })
      continue
    }
    const recipe = recipes.get(s.recipeId)
    if (!recipe) {
      slots.push({ ...base, status: 'skipped', reason: 'recipe_missing' })
      continue
    }
    const meal = existing.get(key)
    const repeats = repeating.get(key) ?? []
    if (meal && meal.recipe_id === recipe.id) {
      slots.push({ ...base, status: 'unchanged', mealId: meal.id, title: meal.title })
      unchanged.push({ meal, recipe })
      continue
    }
    // Only repeats fall on the day, and the oldest one's first linked dish is the planned recipe: nothing is written.
    if (!meal && repeats.length > 0 && linkedRecipeIds(repeats[0])[0] === recipe.id) {
      slots.push({ ...base, status: 'unchanged', title: repeats[0].title })
      unchangedRepeats.push(key)
      continue
    }
    if (meal || repeats.length > 0) {
      // A repeat is never ours: only meals rows come from a plan.
      const ours = !!meal && meal.recipe_id !== null && previousRecipe.get(key) === meal.recipe_id
      if (!ours && !replaceAll && !replaceSlots.has(key)) {
        slots.push({ ...base, status: 'skipped', reason: 'existing_meal', mealId: meal?.id, title: meal?.title ?? repeats[0].title })
        continue
      }
    }
    const { refused } = checkRecipe(toPlannerRecipe(recipe), s.slot, s.date, food, checked)
    if (refused !== null) {
      slots.push({ ...base, status: 'skipped', reason: refused, title: recipe.title })
      continue
    }
    // Replacing a day a repeat falls on skips that day of the repeat, in this transaction (design section 9). Only a
    // replace the family chose does: a plan following its own earlier meal (`previous`) leaves the repeats alone.
    if (replaceAll || replaceSlots.has(key)) {
      for (const series of repeats) {
        await r.mealSeries.skipDay(series.id, s.date)
        touched.add('meal_series')
      }
    }
    const written = await r.meals.upsertSlot({
      household_id: householdId,
      date: s.date,
      meal_type: s.slot,
      title: recipe.title,
      recipe_id: recipe.id,
    })
    touched.add('meals')
    slots.push(
      meal
        ? { ...base, status: 'replaced', mealId: written.id, title: written.title, previousRecipeId: meal.recipe_id, previousTitle: meal.title }
        : repeats.length > 0
          ? {
              ...base,
              status: 'replaced',
              mealId: written.id,
              title: written.title,
              previousRecipeId: linkedRecipeIds(repeats[0])[0] ?? null,
              previousTitle: repeats[0].title,
            }
          : { ...base, status: 'created', mealId: written.id, title: written.title }
    )
    changed.push({ meal: written, recipe })
  }

  // --- Calendar events ----------------------------------------------------------------------------
  const events = { created: 0, updated: 0, unchanged: 0 }
  if (options.calendar !== false) {
    const applied = [...changed, ...unchanged]
    const before = new Map<string, EventRecord>()
    for (const e of await r.events.listForMeals(applied.map((x) => x.meal.id))) if (e.meal_id) before.set(e.meal_id, e)
    for (const { meal } of changed) {
      // A created or replaced meal: the event follows its title (upsertForMeal keeps times the user set).
      const after = await r.events.upsertForMeal(meal.id)
      if (!after) continue
      const old = before.get(meal.id)
      if (!old) events.created++
      else if (old.title !== after.title) events.updated++
      else events.unchanged++
      if (!old || old.title !== after.title) touched.add('events')
    }
    for (const { meal } of unchanged) {
      // A meal already in place: only a missing event is created. An existing one is left exactly as it is,
      // because upsertForMeal would reset a title the user changed on the calendar.
      if (before.has(meal.id)) {
        events.unchanged++
        continue
      }
      if (await r.events.upsertForMeal(meal.id)) {
        events.created++
        touched.add('events')
      }
    }
  }

  // --- Groceries ----------------------------------------------------------------------------------
  let groceries: ApplySummary['groceries'] = null
  if (wantGroceries) {
    // A created or replaced meal has one dish, the planned recipe. A meal already in place buys every
    // linked dish, its extra dishes too (design section 9).
    const wanted: { date: string; recipeIds: string[] }[] = changed.map(({ meal, recipe }) => ({ date: meal.date, recipeIds: [recipe.id] }))
    // A slot already in place buys every linked dish of its meal and of every repeat that falls on it (P6).
    if (wantGroceries.includeUnchanged) {
      for (const { meal } of unchanged) wanted.push({ date: meal.date, recipeIds: slotRecipeIds(slotKey(meal.date, meal.meal_type)) })
      for (const key of unchangedRepeats) wanted.push({ date: key.split('\u0000')[0], recipeIds: slotRecipeIds(key) })
    }
    if (wantLocked) {
      for (const sl of plan.slots) {
        if (sl.source !== 'locked') continue
        const key = slotKey(sl.date, sl.slot)
        const inPlace = existing.has(key) || repeating.has(key)
        wanted.push({ date: sl.date, recipeIds: inPlace ? slotRecipeIds(key) : sl.recipeId ? [sl.recipeId] : [] })
      }
    }
    // Extra dishes' recipes were not read with the plan's.
    const unread = [...new Set(wanted.flatMap((w) => w.recipeIds))].filter((id) => !recipes.has(id))
    for (const x of await r.recipes.getMany(unread)) recipes.set(x.id, x)
    const buyFor: { date: string; recipe: RecipeRecord }[] = wanted.flatMap(({ date, recipeIds }) =>
      recipeIds.flatMap((id) => {
        const recipe = recipes.get(id)
        return recipe ? [{ date, recipe }] : []
      })
    )
    const pantryRows = await r.pantry.list(householdId)
    const pantry: PlannerPantryItem[] = pantryRows.map((p) => ({ name: p.name, expiresOn: p.expires_on }))
    // The same staples the Plan my week preview skipped: names saved in the meal planning settings plus pantry staples.
    const staples = effectiveStaples(
      resolveMealPlanSettings(household.settings).staples,
      pantryRows.filter((p) => p.is_staple).map((p) => p.name)
    )
    const items = await r.listItems.list(wantGroceries.listId)
    const result = groceryAdditions({
      meals: buyFor.map(({ date, recipe }) => ({ recipe: toPlannerRecipe(recipe), date })),
      pantry,
      staples,
      householdSize: wantGroceries.householdSize,
      list,
      items,
    })
    if (!result.ok) throw new Rejected(result.error)
    const added: ListItemRecord[] = []
    for (const line of result.lines) {
      added.push(await r.listItems.create({ list_id: wantGroceries.listId, text: line }))
    }
    if (added.length > 0) touched.add('list_items')
    groceries = {
      listId: wantGroceries.listId,
      added,
      additions: result.additions,
      skipped: result.skipped,
      shortfalls: result.skipped.filter((x) => x.reason === 'on_list'),
      unparseable: result.unparseable,
      headings: result.headings,
    }
  }

  const count = (status: SlotStatus) => slots.filter((s) => s.status === status).length
  return {
    plannerVersion: plan.plannerVersion,
    seed: plan.seed,
    slots,
    meals: { created: count('created'), replaced: count('replaced'), unchanged: count('unchanged'), skipped: count('skipped') },
    skipped: slots.filter((s) => s.status === 'skipped'),
    events,
    groceries,
  }
}
