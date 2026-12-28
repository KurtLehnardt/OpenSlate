/**
 * Add the whole week's ingredients to a shopping list (issue #172).
 *
 * Three steps, so nothing is written until the user confirms:
 *   1. `buildWeekGroceries` (PURE) turns the week's meals into preview rows.
 *      Every linked dish of a meal counts, the extra dishes too, and every
 *      day a repeating meal falls on counts as a meal (meal planner depth,
 *      docs/specs/meal-planner-depth.md section 9).
 *   2. `loadWeekGroceries` reads the database and calls step 1.
 *   3. `addWeekToList` writes the rows the user left ticked in ONE `repos.tx`
 *      (which also writes change_log, through the table triggers), and
 *      `undoWeekToList` reverts exactly what step 3 wrote, also in one tx.
 *
 * The aggregation is the one the Plan my week sheet uses (`groceryAdditions`
 * in grocery.ts, over @skylite/shared): ingredients are merged by their match
 * key ("Flour" and "2 cups flour, sifted" are one ingredient), amounts add when
 * the units are compatible (1 cup + 2 tbsp = 1 1/8 cups) and stay separate
 * lines when they are not (1 cup rice and 1 package rice). The pantry and the
 * staples are subtracted by presence (a pantry item covers an ingredient
 * whatever its quantity, as #77 asks; the web app has no pantry step).
 *
 * Items already on the list are never duplicated. An unchecked item with the
 * same ingredient is topped up to what the week needs when its unit is
 * compatible and the list says less in total ("2 cups flour" becomes "3 cups
 * flour"; every matching item counts, and the item's own wording, such as
 * "(King Arthur)", is kept), left alone when the list already says enough, and a
 * separate line is added when no item's unit can be compared. Topping up (not
 * adding) keeps a second run a no-op.
 */
import {
  canonicalUnit,
  convertQuantity,
  createParseCache,
  formatQuantity,
  ingredientMatchKey,
  parseIngredientLine,
  type CanonicalUnit,
  type Measure,
} from '@skylite/shared'
import { emit } from '../db/bus'
import type { Repos } from '../db/repos/types'
import type { ListItemRecord } from '../db/rows'
import { toPlannerRecipe } from './apply'
import {
  groceryAdditions,
  type GroceryHeading,
  type GroceryListItem,
  type GroceryMeal,
  type GroceryPantryItem,
  type GroceryUnparseable,
} from './grocery'
import { categoriesOf, isHidden } from './categories'
import { linkedRecipeIds } from '../meal-dishes'
import { seriesOccurrences } from '../meal-series'
import { effectiveStaples, resolveMealPlanSettings } from './settings'

/** One line of the preview sheet. */
export interface WeekRow {
  /** Stable within a preview: `add:<text>` or `update:<itemId>`. */
  id: string
  kind: 'add' | 'update'
  /** Ingredient match key. */
  key: string
  /** The text the list item gets: "3 cups flour". */
  text: string
  /** Ingredient name as written in the recipes, for the screen reader and the sheet. */
  name: string
  /** update: the list item to change, and the text it has now. */
  itemId?: string
  before?: string
  /** Recipes that need it, sorted. */
  recipeIds: string[]
}

export interface WeekGroceriesInput {
  meals: readonly GroceryMeal[]
  pantry: readonly GroceryPantryItem[]
  staples?: readonly string[]
  householdSize?: number | null
  list: { id?: string; list_type?: string | null } | null | undefined
  items: readonly (GroceryListItem & { id?: string })[]
}

export type WeekGroceriesError = { code: 'list_missing' | 'list_not_shopping'; message: string }

export type WeekGroceries =
  | {
      ok: true
      rows: WeekRow[]
      /** Ingredients left out because the pantry has them. */
      pantrySkipped: number
      /** Ingredients left out because a staple covers them. */
      stapleSkipped: number
      /** Ingredients the list already has in enough quantity. */
      onListSkipped: number
      unparseable: GroceryUnparseable[]
      headings: GroceryHeading[]
    }
  | { ok: false; error: WeekGroceriesError }

/** The top of a range counts ("2-3 cloves" is 3), like the amount the shopping list buys. */
function measureOf(text: string): Measure {
  const p = parseIngredientLine(text)
  const max = p.quantityMax
  const quantity = typeof max === 'number' && Number.isFinite(max) && (p.quantity === null || max > p.quantity) ? max : p.quantity
  return { quantity, unit: p.unit }
}

/** `quantity` of `from` expressed in `to`, or null when the two cannot be compared. */
function inUnit(quantity: number, from: CanonicalUnit | null, to: CanonicalUnit | null): number | null {
  if (from === to) return quantity
  if (from === null || to === null) return null
  return convertQuantity(quantity, from, to)
}

const NUMBER = String.raw`(?:\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?|[\u00bc-\u00be\u2150-\u215e])`
const AMOUNT = new RegExp(String.raw`^\s*${NUMBER}(?:\s*(?:-|\u2013|to)\s*${NUMBER})?\s*`, 'i')

/**
 * `text` with its amount replaced by `quantity` of `unit`, keeping everything
 * after the amount as the user wrote it ("2 cups flour (King Arthur)" becomes
 * "3 cups flour (King Arthur)"). Null when the line does not start with an
 * amount and unit this can read, so the caller falls back to the needed line.
 */
function withAmount(text: string, quantity: number, unit: CanonicalUnit | null): string | null {
  const m = AMOUNT.exec(text)
  if (!m) return null
  let rest = text.slice(m[0].length)
  if (unit !== null) {
    const words = rest.split(/\s+/)
    let used = 0
    for (const n of [1, 2]) {
      if (words.length >= n && canonicalUnit(words.slice(0, n).join(' ')) === unit) {
        used = n
        break
      }
    }
    if (used === 0) return null
    rest = words.slice(used).join(' ')
  }
  if (rest.trim() === '') return null
  return `${formatQuantity(quantity, unit)} ${rest.trim()}`
}

/**
 * The preview rows for `meals` against the target list. PURE: no database,
 * no clock. An empty week gives no rows. A list that is missing or is not a
 * shopping list gives a typed error (nothing may be added to it).
 */
export function buildWeekGroceries(input: WeekGroceriesInput): WeekGroceries {
  // One parse cache for every pass: each recipe line is parsed once.
  const parseCache = createParseCache()
  const base = { meals: input.meals, householdSize: input.householdSize, list: input.list, items: input.items, parseCache }
  const result = groceryAdditions({ ...base, pantry: input.pantry, staples: input.staples })
  if (!result.ok) return { ok: false, error: { code: result.error.code, message: result.error.message } }

  // What the pantry covered: the week's ingredients with the staples ignored, without and with the pantry.
  // Staples are ignored on purpose, so a pantry item that is also a staple counts as pantry-covered.
  const needKeys = (r: ReturnType<typeof groceryAdditions>) =>
    new Set(r.ok ? [...r.additions.map((a) => a.key), ...r.skipped.filter((s) => s.reason === 'on_list').map((s) => s.key)] : [])
  const allKeys = needKeys(groceryAdditions({ ...base, pantry: [], staples: [] }))
  const notInPantry = needKeys(groceryAdditions({ ...base, pantry: input.pantry, staples: [] }))
  const pantrySkipped = [...allKeys].filter((k) => !notInPantry.has(k)).length

  const rows: WeekRow[] = result.additions.map((a) => ({
    id: `add:${a.text}`,
    kind: 'add',
    key: a.key,
    text: a.text,
    name: a.key,
    recipeIds: a.recipeIds,
  }))

  // The unchecked list items by ingredient key, each key and amount worked out once.
  const onList = new Map<string, { item: WeekGroceriesInput['items'][number]; measure: Measure }[]>()
  for (const item of input.items) {
    if (!item || item.checked || typeof item.text !== 'string') continue
    const key = ingredientMatchKey(item.text)
    if (key === '') continue
    const entry = { item, measure: measureOf(item.text) }
    const bucket = onList.get(key)
    if (bucket) bucket.push(entry)
    else onList.set(key, [entry])
  }

  // Ingredients with an unchecked line on the list: leave it, top it up, or add a separate line.
  let onListSkipped = 0
  for (const skip of result.skipped) {
    if (skip.reason !== 'on_list') continue
    const there = onList.get(skip.key) ?? []
    let covered = true
    for (const needed of skip.needed ?? []) {
      const need = measureOf(needed)
      if (need.quantity === null) continue
      // Everything on the list in a unit that compares with the need, summed in the need's unit.
      let total = 0
      let satisfied = false
      let first: (typeof there)[number] | null = null
      for (const entry of there) {
        if (entry.measure.quantity === null) {
          // "flour" with no amount: the user already wrote it down.
          if (entry.measure.unit === need.unit || entry.measure.unit === null) {
            satisfied = true
            break
          }
          continue
        }
        const converted = inUnit(entry.measure.quantity, entry.measure.unit, need.unit)
        if (converted === null) continue
        first ??= entry
        total += converted
      }
      if (satisfied || (first && total + 1e-9 >= need.quantity)) continue
      covered = false
      if (first && first.item.id) {
        const mine = first.measure
        const ownUnitDeficit = inUnit(need.quantity - total, need.unit, mine.unit)
        const quantity = ownUnitDeficit === null ? null : Number((mine.quantity! + ownUnitDeficit).toPrecision(12))
        const text = (quantity !== null ? withAmount(first.item.text, quantity, mine.unit) : null) ?? needed
        rows.push({ id: `update:${first.item.id}`, kind: 'update', key: skip.key, text, name: skip.name, itemId: first.item.id, before: first.item.text, recipeIds: [] })
      } else {
        rows.push({ id: `add:${needed}`, kind: 'add', key: skip.key, text: needed, name: skip.name, recipeIds: [] })
      }
    }
    if (covered) onListSkipped++
  }

  rows.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.text < b.text ? -1 : a.text > b.text ? 1 : 0))
  // Names for the add rows come from the planner's own key; prefer the spelling the recipes used when known.
  const names = new Map(result.skipped.map((s) => [s.key, s.name]))
  for (const r of rows) r.name = names.get(r.key) ?? r.name
  return {
    ok: true,
    rows,
    pantrySkipped,
    stapleSkipped: result.skipped.filter((s) => s.reason === 'staple').length,
    onListSkipped,
    unparseable: result.unparseable,
    headings: result.headings,
  }
}

/** What `loadWeekGroceries` returns: the preview plus counts for the sheet. */
export type WeekPreview =
  | ({ mealCount: number; recipeCount: number } & Extract<WeekGroceries, { ok: true }>)
  | { ok: false; error: WeekGroceriesError | { code: 'household_missing'; message: string } }

export interface WeekOptions {
  repos: Repos
  /** First and last day of the week, `YYYY-MM-DD`. */
  startDate: string
  endDate: string
  listId: string
  /** People to feed. Recipes carry no servings locally, so this is passed through and normally has no effect. */
  householdSize?: number | null
}

/** Read the week, the pantry, the staples and the list, and build the preview. Writes nothing. */
export async function loadWeekGroceries(options: WeekOptions): Promise<WeekPreview> {
  const { repos } = options
  const household = await repos.households.get()
  if (!household) return { ok: false, error: { code: 'household_missing', message: 'There is no household to plan meals for.' } }

  // A hidden meal category stays in the database but is not shown and not shopped for (design 5.2, the owner's decision).
  const categories = categoriesOf(household.settings)
  const meals = (await repos.meals.listRange(household.id, options.startDate, options.endDate)).filter((m) => !isHidden(categories, m.meal_type))
  // Every day a repeating meal falls on in the week counts as a meal (P6): skipped days are not occurrences, and a
  // hidden category's repeats are left out like its meals.
  const repeats = seriesOccurrences(
    await repos.mealSeries.listRange(household.id, options.startDate, options.endDate),
    options.startDate,
    options.endDate
  ).filter((o) => !isHidden(categories, o.series.meal_type))
  const days: { date: string; recipeIds: string[] }[] = [
    ...meals.map((m) => ({ date: m.date, recipeIds: linkedRecipeIds(m) })),
    ...repeats.map((o) => ({ date: o.date, recipeIds: linkedRecipeIds(o.series) })),
  ]
  // Every linked dish of every meal and repeat, the first and the extra ones (design section 9); a typed dish adds nothing.
  const recipeIds = [...new Set(days.flatMap((d) => d.recipeIds))]
  const recipes = new Map((await repos.recipes.getMany(recipeIds)).map((r) => [r.id, r]))
  let mealCount = 0
  const planned: GroceryMeal[] = days.flatMap((m) => {
    const found = m.recipeIds.flatMap((id) => {
      const recipe = recipes.get(id)
      return recipe ? [{ recipe: toPlannerRecipe(recipe), date: m.date }] : []
    })
    if (found.length > 0) mealCount++
    return found
  })

  const pantryRows = await repos.pantry.list(household.id)
  const staples = effectiveStaples(
    resolveMealPlanSettings(household.settings).staples,
    pantryRows.filter((p) => p.is_staple).map((p) => p.name)
  )
  const found = await repos.lists.get(options.listId)
  const list = found && found.household_id === household.id ? found : null
  const items = list ? await repos.listItems.list(list.id) : []

  const built = buildWeekGroceries({
    meals: planned,
    pantry: pantryRows.map((p) => ({ name: p.name, expiresOn: p.expires_on })),
    staples,
    householdSize: options.householdSize,
    list,
    items,
  })
  if (!built.ok) return built
  return { ...built, mealCount, recipeCount: new Set(planned.map((m) => m.recipe.id)).size }
}

export type WeekApplyError = { code: 'household_missing' | 'list_missing' | 'list_not_shopping'; message: string }

/** What a confirmed add wrote. Hand it to `undoWeekToList` to revert it. */
export interface WeekAdded {
  listId: string
  /** The rows created. */
  added: ListItemRecord[]
  /** The rows changed, with the text before and after. */
  updated: { id: string; before: string; after: string }[]
  /** Rows not written because the list changed since the preview (already there, edited, checked or deleted). */
  stale: number
}

export type WeekApplyResult = { ok: true; result: WeekAdded } | { ok: false; error: WeekApplyError }

class Rejected extends Error {
  constructor(readonly error: WeekApplyError) {
    super(error.message)
  }
}

/**
 * Write the confirmed rows to the list in ONE `repos.tx`. Anything that throws
 * rolls back every row (items and their change_log entries) and rethrows. An
 * expected problem (no household, list gone or not a shopping list) comes back
 * as `{ ok: false }` before the first write. The list is read again inside the
 * transaction, so a row the list has since covered is skipped (`stale`) instead
 * of duplicated.
 */
export async function addWeekToList(repos: Repos, listId: string, rows: readonly WeekRow[]): Promise<WeekApplyResult> {
  try {
    const result = await repos.tx(async (r) => {
      const household = await r.households.get()
      if (!household) throw new Rejected({ code: 'household_missing', message: 'There is no household.' })
      const found = await r.lists.get(listId)
      const list = found && found.household_id === household.id ? found : null
      const check = groceryAdditions({ meals: [], pantry: [], list, items: [] })
      if (!check.ok) throw new Rejected({ code: check.error.code, message: check.error.message })

      const items = await r.listItems.list(listId)
      const live = new Map(items.map((i) => [i.id, i]))
      const texts = new Set(items.filter((i) => !i.checked).map((i) => i.text.trim().toLowerCase()))
      const out: WeekAdded = { listId, added: [], updated: [], stale: 0 }
      for (const row of rows) {
        if (row.kind === 'update') {
          const item = row.itemId ? live.get(row.itemId) : undefined
          if (!item || item.checked || item.text !== row.before) {
            out.stale++
            continue
          }
          const changed = await r.listItems.update(item.id, { text: row.text })
          if (!changed) {
            out.stale++
            continue
          }
          out.updated.push({ id: item.id, before: item.text, after: changed.text })
          texts.add(row.text.trim().toLowerCase())
          continue
        }
        const norm = row.text.trim().toLowerCase()
        if (norm === '' || texts.has(norm)) {
          out.stale++
          continue
        }
        texts.add(norm)
        out.added.push(await r.listItems.create({ list_id: listId, text: row.text }))
      }
      return out
    })
    if (result.added.length > 0 || result.updated.length > 0) emit('list_items')
    return { ok: true, result }
  } catch (err) {
    if (err instanceof Rejected) return { ok: false, error: err.error }
    throw err
  }
}

/**
 * Revert `addWeekToList` in one transaction: delete the items it created and
 * put back the text of the ones it changed. An item the user has since edited,
 * checked off or removed is left as it is. Returns how many rows were reverted.
 */
export async function undoWeekToList(repos: Repos, done: WeekAdded): Promise<{ removed: number; restored: number }> {
  const out = await repos.tx(async (r) => {
    let removed = 0
    let restored = 0
    for (const item of done.added) {
      const now = await r.listItems.get(item.id)
      if (now && !now.checked && now.text === item.text && (await r.listItems.remove(item.id))) removed++
    }
    for (const u of done.updated) {
      const now = await r.listItems.get(u.id)
      if (now && !now.checked && now.text === u.after && (await r.listItems.update(u.id, { text: u.before }))) restored++
    }
    return { removed, restored }
  })
  if (out.removed > 0 || out.restored > 0) emit('list_items')
  return out
}

/** The one-line summary for the toast and the sheet: "Added 6 items, updated 1. 3 already in the pantry." */
export function weekSummary(done: Pick<WeekAdded, 'added' | 'updated'>, preview?: { pantrySkipped: number; chosenSkipped?: number }): string {
  const parts: string[] = []
  const a = done.added.length
  const u = done.updated.length
  if (a > 0) parts.push(`Added ${a} ${a === 1 ? 'item' : 'items'}`)
  if (u > 0) parts.push(a > 0 ? `updated ${u}` : `Updated ${u} ${u === 1 ? 'item' : 'items'}`)
  let text = parts.length > 0 ? parts.join(', ') : 'Nothing added'
  const skipped = preview?.pantrySkipped ?? 0
  if (skipped > 0) text += `. ${skipped} already in the pantry`
  const onHand = preview?.chosenSkipped ?? 0
  if (onHand > 0) text += `. ${onHand} already on hand`
  return `${text}.`
}

/** The toast after Undo, from what was actually reverted (an item the user changed since is left alone). */
export function undoSummary(done: Pick<WeekAdded, 'added' | 'updated'>, reverted: { removed: number; restored: number }): string {
  const expected = done.added.length + done.updated.length
  const did = reverted.removed + reverted.restored
  if (did >= expected) return 'Undone. The list is as it was.'
  if (did === 0) return 'Nothing undone. Those items were changed since, so they were left alone.'
  const left = expected - did
  return `Undone ${did} of ${expected}. ${left} ${left === 1 ? 'item was' : 'items were'} changed since and left alone.`
}
