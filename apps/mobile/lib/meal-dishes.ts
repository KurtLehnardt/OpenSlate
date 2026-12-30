/**
 * A meal's dishes and members (meal planner depth P2, issue #306; design
 * docs/specs/meal-planner-depth.md 5.1, 5.4, 5.5, 5.6 and 10.1).
 *
 * A meals row (or a meal_series row) holds its first dish in title and
 * recipe_id, with the id COALESCE(first_dish_id, id), and the dishes after it
 * in extra_dishes. These helpers turn the columns into a dish list and back,
 * clean dish titles, keep dish ids unique, and answer the questions readers ask
 * (a slot's dishes in order, who a meal is for, which dishes break a diet).
 *
 * PURE: no database, no clock. The one random input, a new dish id, is passed
 * in by the caller (the repository uses generateId).
 */
import type { MealDish, MealRecord, MealSeriesRecord, RecipeRecord } from './db/rows'
import { MAX_DISH_TITLE_CHARS, MAX_EXTRA_DISHES, MAX_MEAL_ID_CHARS, MAX_MEAL_MEMBERS } from './db/row-validator'
import { effectiveSelection } from './calendar-filter'
import { recipeDietProblem } from './meal-plan/diet-check'
import { leftoverProblem } from './recipe-ideas/leftover-food'
import { isLeftoverTitle } from './recipe-ideas/leftovers'

export type Dish = MealDish

/** A dish as a caller hands it in: a known id keeps the dish, no id makes a new one. */
export interface DishInput {
  id?: string
  title: string
  recipe_id?: string | null
}

/** At most this many dishes in a meal or a series: the first and MAX_EXTRA_DISHES after it. */
export const MAX_DISHES = MAX_EXTRA_DISHES + 1

export const TOO_MANY_DISHES_MESSAGE = `A meal can have at most ${MAX_DISHES} dishes. Remove one first.`
export const BLANK_DISH_MESSAGE = 'A dish needs a name.'
export const LONG_DISH_MESSAGE = `A dish name can be at most ${MAX_DISH_TITLE_CHARS} characters.`
export const TOO_MANY_MEMBERS_MESSAGE = `A meal can be for at most ${MAX_MEAL_MEMBERS} members.`

/** The row columns that hold the dishes. */
export type DishColumns = Pick<MealRecord, 'title' | 'recipe_id' | 'first_dish_id' | 'extra_dishes'>
type DishRow = DishColumns & { id: string }

/** The first dish's id: first_dish_id, or the row's own id. */
export const firstDishId = (row: Pick<MealRecord, 'id' | 'first_dish_id'>): string => row.first_dish_id ?? row.id

/** The row's dishes in order, the first included. */
export function dishesOf(row: DishRow): Dish[] {
  return [{ id: firstDishId(row), title: row.title, recipe_id: row.recipe_id ?? null }, ...row.extra_dishes.map((d) => ({ ...d }))]
}

// ---------------------------------------------------------------------------
// Titles
// ---------------------------------------------------------------------------

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g

/** `s` cut to at most `max` UTF-16 code units, never between the two halves of a surrogate pair. */
export function cutUtf16(s: string, max: number): string {
  if (s.length <= max) return s
  let end = max
  const last = s.charCodeAt(end - 1)
  if (last >= 0xd800 && last <= 0xdbff) end -= 1
  return s.slice(0, end)
}

const BREAKS = /[\t\n\r\u0085]+/g

/**
 * A title fit for a dish: tabs and line breaks (\t, \n, \r, U+0085) become a
 * space, so "Tacos\nrice" reads "Tacos rice"; every other control character is
 * removed; runs of spaces collapse to one; the ends are trimmed.
 */
export const cleanDishTitle = (title: string): string =>
  title.replace(BREAKS, ' ').replace(CONTROL_CHARS, '').replace(/ {2,}/g, ' ').trim()

/** Why a title the family typed cannot be a dish's name (after cleaning), or null. */
export function dishTitleProblem(title: string): string | null {
  const clean = cleanDishTitle(title)
  if (clean === '') return BLANK_DISH_MESSAGE
  if (clean.length > MAX_DISH_TITLE_CHARS) return LONG_DISH_MESSAGE
  return null
}

/**
 * A title that has to become a valid extra dish without asking anyone: a first
 * dish's title from before v11 (never validated) moving into extra_dishes. It
 * is cleaned (cleanDishTitle: tabs and line breaks become a space, other
 * control characters go, spaces collapse, ends trimmed), becomes `fallback` (the
 * category's display name) when that leaves nothing, and is cut to
 * MAX_DISH_TITLE_CHARS UTF-16 code units without splitting a surrogate pair.
 */
export function normaliseDishTitle(title: string, fallback: string): string {
  let out = cutUtf16(cleanDishTitle(title), MAX_DISH_TITLE_CHARS).trim()
  if (out === '') out = cutUtf16(cleanDishTitle(fallback), MAX_DISH_TITLE_CHARS).trim()
  return out === '' ? 'Meal' : out
}

// ---------------------------------------------------------------------------
// Ids
// ---------------------------------------------------------------------------

const isDishId = (v: unknown): v is string => typeof v === 'string' && v.length >= 1 && v.length <= MAX_MEAL_ID_CHARS

/**
 * `dishes` with every id unique, and none of them in `taken`: a missing,
 * invalid, taken or repeated id is replaced by `newId()`. Dish ids only need to
 * be unique within one meal (5.5).
 */
export function withUniqueIds<D extends { id?: string }>(
  dishes: readonly D[],
  taken: Iterable<string>,
  newId: () => string
): (D & { id: string })[] {
  const used = new Set(taken)
  return dishes.map((d) => {
    let id = d.id
    while (!isDishId(id) || used.has(id)) id = newId()
    used.add(id)
    return { ...d, id }
  })
}

/**
 * The columns that store `dishes` on row `rowId`. The first dish goes to
 * title and recipe_id with its id in first_dish_id (NULL when it is the row's
 * own id); every later dish goes to extra_dishes, its title normalised with
 * `fallback` (normaliseDishTitle), so a legacy first title that moves back
 * makes a row the validator accepts. Throws TOO_MANY_DISHES_MESSAGE above
 * MAX_DISHES, and on an empty list.
 */
export function dishColumns(rowId: string, dishes: readonly Dish[], fallback: string): DishColumns {
  if (dishes.length === 0) throw new Error('A meal needs at least one dish.')
  if (dishes.length > MAX_DISHES) throw new Error(TOO_MANY_DISHES_MESSAGE)
  const [first, ...rest] = dishes
  return {
    title: first.title,
    recipe_id: first.recipe_id ?? null,
    first_dish_id: first.id === rowId ? null : first.id,
    extra_dishes: rest.map((d) => ({ id: d.id, title: normaliseDishTitle(d.title, fallback), recipe_id: d.recipe_id ?? null })),
  }
}

/** The same dish titles in the same order (what a linked event's title is made of). */
export const sameDishTitles = (a: readonly Dish[], b: readonly Dish[]): boolean =>
  a.length === b.length && a.every((d, i) => d.title === b[i].title)

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

/** member_ids as stored: unique, in order. Throws above MAX_MEAL_MEMBERS or on an id that is not 1 to 100 characters. */
export function normaliseMealMembers(ids: readonly unknown[]): string[] {
  const out: string[] = []
  for (const id of ids) {
    if (!isDishId(id)) throw new Error('A meal can only be for members of the household.')
    if (!out.includes(id)) out.push(id)
  }
  if (out.length > MAX_MEAL_MEMBERS) throw new Error(TOO_MANY_MEMBERS_MESSAGE)
  return out
}

/** The meal's members who are active members of the household. Empty means the whole family (5.4). */
export function activeMealMembers(
  memberIds: readonly string[],
  members: readonly { id: string; deleted_at?: string | null }[]
): string[] {
  const active = new Set(members.filter((m) => !m.deleted_at).map((m) => m.id))
  return [...new Set(memberIds)].filter((id) => active.has(id))
}

/**
 * Whether a meal or series for `memberIds` shows under the grid's member
 * filter, with the calendar's selection logic (lib/calendar-filter.ts): no
 * selection shows everything; a meal for the whole family (no active member)
 * always shows; otherwise one of its active members must be selected.
 */
export function mealMatchesFilter(
  memberIds: readonly string[],
  selected: readonly string[],
  activeMemberIds: readonly string[]
): boolean {
  const effective = effectiveSelection(selected, activeMemberIds)
  if (effective.length === 0) return true
  const active = new Set(activeMemberIds)
  const mine = memberIds.filter((id) => active.has(id))
  if (mine.length === 0) return true
  return mine.some((id) => effective.includes(id))
}

// ---------------------------------------------------------------------------
// A slot
// ---------------------------------------------------------------------------

/** One dish shown in a slot, with the row it comes from. */
export interface SlotDish {
  dish: Dish
  source: 'meal' | 'series'
  /** The meals row id or the meal_series row id. */
  rowId: string
  memberIds: string[]
}

type SeriesForSlot = Pick<MealSeriesRecord, 'id' | 'title' | 'recipe_id' | 'first_dish_id' | 'extra_dishes' | 'member_ids' | 'created_at'>

/**
 * A slot's dishes in the order of 5.3: the day's meals row first (if any),
 * then every series that occurs in the slot that day, oldest first
 * (created_at, then id). `series` is the slot's occurrences on that day.
 */
export function slotDishes(meal: (DishRow & Pick<MealRecord, 'member_ids'>) | null, series: readonly SeriesForSlot[]): SlotDish[] {
  const out: SlotDish[] = []
  if (meal) for (const dish of dishesOf(meal)) out.push({ dish, source: 'meal', rowId: meal.id, memberIds: meal.member_ids })
  const ordered = [...series].sort((a, b) =>
    a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  )
  for (const s of ordered) for (const dish of dishesOf(s)) out.push({ dish, source: 'series', rowId: s.id, memberIds: s.member_ids })
  return out
}

// ---------------------------------------------------------------------------
// Recipes and diet
// ---------------------------------------------------------------------------

/** The recipe a dish links to, or null: no link, or an id that names no recipe (a row from sync, a backup or an older build). */
export function linkedRecipe<R extends { id: string }>(dish: Pick<Dish, 'recipe_id'>, recipesById: ReadonlyMap<string, R>): R | null {
  return dish.recipe_id ? recipesById.get(dish.recipe_id) ?? null : null
}

/**
 * The recipe ids of a row's linked dishes, in dish order (the first dish, then
 * the extra ones). An id can name no recipe (5.6): callers look each one up
 * and skip what they do not find.
 */
export function linkedRecipeIds(row: DishRow): string[] {
  return dishesOf(row).flatMap((d) => (d.recipe_id ? [d.recipe_id] : []))
}

/**
 * The diet problem of each linked dish that has one, by dish id (recipeDietProblem). A dish that is leftovers has no
 * link, and is warned of as the recipe of its name is (leftover-food.ts).
 */
export function dishDietProblems(
  dishes: readonly Dish[],
  recipesById: ReadonlyMap<string, Pick<RecipeRecord, 'id' | 'title' | 'ingredients' | 'tags'>>,
  householdSettings: unknown
): Map<string, string> {
  const out = new Map<string, string>()
  for (const dish of dishes) {
    const recipe = linkedRecipe(dish, recipesById)
    const problem = recipe
      ? recipeDietProblem(recipe, householdSettings)
      : isLeftoverTitle(dish.title)
        ? leftoverProblem(dish.title, recipesById.values(), householdSettings)
        : null
    if (problem) out.set(dish.id, problem)
  }
  return out
}
