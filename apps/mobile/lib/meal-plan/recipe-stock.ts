/**
 * What is in stock for ONE recipe (issue #70), and the rows to add the missing
 * ingredients to a shopping list.
 *
 * Built on the week-to-list code (issue #172, week-groceries.ts) and not
 * beside it: the recipe is a one-meal week. So the pantry rule (presence only,
 * `pantryCoversIngredient` through `shoppingSources`, expired items skipped on
 * the date), the staples rule, the merge by match key, the top-up of a line
 * the list already has, and the write and Undo (`addWeekToList`,
 * `undoWeekToList`) are the ones the week uses.
 *
 *   markRecipeStock   PURE. Per ingredient line: in the pantry, or missing.
 *   loadRecipeGroceries   reads the database and builds the preview rows.
 */
import { pantryCoversIngredient, shoppingSources, type PlannerPantryItem } from '@skylite/shared'
import type { Repos } from '../db/repos/types'
import type { RecipeRecord } from '../db/rows'
import { toPlannerRecipe } from './apply'
import { buildWeekGroceries, type WeekGroceries, type WeekGroceriesError } from './week-groceries'
import { ideaStock, stillOnHand } from '../recipe-ideas/stock'
import { resolveMealPlanSettings } from './settings'

/** The two states the recipe screen shows. A line that is no ingredient (a heading) has neither. */
export type StockStatus = 'in_pantry' | 'missing'

export interface LineStock {
  /** The ingredient line as the planner reads it ("2 cups flour"). */
  line: string
  status: StockStatus
  /** Why it is in stock: a pantry item, a staple (staples are always on hand), or something somebody chose in "What can I make?". */
  via?: 'pantry' | 'staple' | 'chosen'
}

export interface RecipeStock {
  lines: ReadonlyMap<string, LineStock>
  /** Ingredient entries of the recipe in the pantry (or covered by a staple). */
  inPantry: number
  /** Ingredient entries of the recipe that are missing. */
  missing: number
}

type StockRecipe = Pick<RecipeRecord, 'id' | 'title' | 'ingredients' | 'tags'>

/**
 * The planner lines of one stored ingredient (a recipe row keeps objects or,
 * from older imports, strings). Usually one line.
 */
export function ingredientLines(entry: unknown): readonly string[] {
  return toPlannerRecipe({ id: '', title: '', ingredients: [entry] as never, tags: [] }).ingredients
}

/**
 * Mark every ingredient line of `recipe` in the pantry or missing. PURE.
 * `date` (`YYYY-MM-DD`) decides whether a pantry item has expired; without it
 * nothing counts as expired. A staple covers a line the pantry does not.
 * Optional lines count only when covered (a missing optional line is never
 * bought, so it is not called missing); headings and unreadable lines get no
 * mark. `chosen` are ingredients somebody said they have: they cover what the
 * pantry and the staples do not, as `suggestMeals` counts them.
 */
export function markRecipeStock(input: {
  recipe: StockRecipe
  pantry: readonly PlannerPantryItem[]
  staples?: readonly string[]
  chosen?: readonly string[]
  date?: string | null
}): RecipeStock {
  const staples = (input.staples ?? []).filter((s): s is string => typeof s === 'string' && s.trim() !== '')
  const [source] = shoppingSources([{ recipe: toPlannerRecipe(input.recipe), date: input.date ?? null }], input.pantry)
  const lines = new Map<string, LineStock>()
  if (!source) return { lines, inPantry: 0, missing: 0 }
  const { covered, missing, optional } = source.coverage
  for (const c of covered) lines.set(c.line, { line: c.line, status: 'in_pantry', via: 'pantry' })
  for (const o of optional) if (o.covered && !lines.has(o.line)) lines.set(o.line, { line: o.line, status: 'in_pantry', via: 'pantry' })
  const chosen = (line: string) => (input.chosen ?? []).some((c) => pantryCoversIngredient(c, line))
  for (const o of optional) if (!lines.has(o.line) && chosen(o.line)) lines.set(o.line, { line: o.line, status: 'in_pantry', via: 'chosen' })
  for (const m of missing) {
    if (lines.has(m.line)) continue
    const staple = staples.some((s) => pantryCoversIngredient(s, m.line))
    if (staple) lines.set(m.line, { line: m.line, status: 'in_pantry', via: 'staple' })
    else if (chosen(m.line)) lines.set(m.line, { line: m.line, status: 'in_pantry', via: 'chosen' })
    else lines.set(m.line, { line: m.line, status: 'missing' })
  }
  // Count per ingredient ENTRY, not per distinct text: two "2 eggs" lines are two ingredients.
  const stock: RecipeStock = { lines, inPantry: 0, missing: 0 }
  const entries: readonly unknown[] = Array.isArray(input.recipe.ingredients) ? input.recipe.ingredients : []
  for (const entry of entries) {
    const mark = stockOfIngredient(stock, entry)
    if (mark?.status === 'in_pantry') stock.inPantry++
    else if (mark?.status === 'missing') stock.missing++
  }
  return stock
}

/** The mark of one stored ingredient: missing when any of its lines is, in the pantry when all marked ones are, null for none. */
export function stockOfIngredient(stock: RecipeStock, entry: unknown): LineStock | null {
  const marks = ingredientLines(entry).flatMap((l) => {
    const m = stock.lines.get(l)
    return m ? [m] : []
  })
  if (marks.length === 0) return null
  return marks.find((m) => m.status === 'missing') ?? marks[0]
}

/** The word for a mark, for the screen reader and the screen: never colour alone. A staple is called a staple. */
export function stockLabel(mark: Pick<LineStock, 'status' | 'via'>): 'in pantry' | 'missing' | 'staple' | 'you have' {
  if (mark.status === 'missing') return 'missing'
  if (mark.via === 'chosen') return 'you have'
  return mark.via === 'staple' ? 'staple' : 'in pantry'
}

export type RecipeGroceriesError = WeekGroceriesError | { code: 'household_missing' | 'recipe_missing'; message: string }

export type RecipePreview =
  | (Extract<WeekGroceries, { ok: true }> & {
      recipeTitle: string
      stock: RecipeStock
      /** Left out only because somebody said they have it: not in `pantrySkipped`, which is the pantry's. */
      chosenSkipped: number
    })
  | { ok: false; error: RecipeGroceriesError }

export interface RecipeOptions {
  repos: Repos
  recipeId: string
  listId: string
  /** Today, `YYYY-MM-DD`, for expiry. */
  date?: string | null
  /** Ingredients somebody said they have ("What can I make?"): not to buy. */
  chosen?: readonly string[]
  /** Ingredients somebody said they don't have: to buy, whatever the pantry and the staples say. */
  saidMissing?: readonly string[]
}

/** Read the recipe, the pantry, the staples and the list, and build the preview of the missing ingredients. Writes nothing. */
export async function loadRecipeGroceries(options: RecipeOptions): Promise<RecipePreview> {
  const { repos } = options
  const household = await repos.households.get()
  if (!household) return { ok: false, error: { code: 'household_missing', message: 'There is no household.' } }
  const recipe = await repos.recipes.get(options.recipeId)
  if (!recipe || recipe.household_id !== household.id) return { ok: false, error: { code: 'recipe_missing', message: 'This recipe is gone.' } }

  const pantryRows = await repos.pantry.list(household.id)
  const onHand = stillOnHand(options.saidMissing ?? [], options.chosen)
  const { pantry, staples } = ideaStock(pantryRows, resolveMealPlanSettings(household.settings).staples, onHand)
  const found = await repos.lists.get(options.listId)
  const list = found && found.household_id === household.id ? found : null
  const items = list ? await repos.listItems.list(list.id) : []

  const request = { meals: [{ recipe: toPlannerRecipe(recipe), date: options.date ?? null }], staples, list, items }
  const chosen = (options.chosen ?? []).map((name) => ({ name }))
  const built = buildWeekGroceries({ ...request, pantry: [...pantry, ...chosen] })
  if (!built.ok) return built
  // Worked out again without what was chosen, so that the two are counted apart.
  const stored = chosen.length > 0 ? buildWeekGroceries({ ...request, pantry }) : built
  const pantrySkipped = stored.ok ? stored.pantrySkipped : built.pantrySkipped
  return {
    ...built,
    pantrySkipped,
    chosenSkipped: built.pantrySkipped - pantrySkipped,
    recipeTitle: recipe.title,
    stock: markRecipeStock({ recipe, pantry, staples, chosen: options.chosen, date: options.date }),
  }
}
