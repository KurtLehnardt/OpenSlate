/**
 * "Swap" in Plan my week (docs/specs/recipe-ideas.md 5.1): "Other ideas for Thursday", the three
 * best recipes for that day with their reasons, and "Choose a recipe". Pure: it builds the input
 * of `suggestMeals` from the sheet's state and reads its result.
 *
 * Two rules hold for both lists. The food settings are never relaxed. A dish that is in the week
 * already is not offered: the planner's proposals, the meals that stay and the meal that the
 * slot would replace.
 */
import { dayNumber, type RecipeUse, type SuggestInput, type SuggestResult, type PlannedSlot } from '@skylite/shared'
import { dayKeyLabel } from '../dates'
import { ideaReason, ideaLabel } from '../recipe-ideas/words'
import { checkRecipe } from '../recipe-ideas/food-check'
import { heardSentences } from './idea-words'
import { constraintsOf, historyMeals, linkedOf, notKnownNote, slotKey, weekEnd, type ReviewData, type ReviewState, type SlotKey } from './review'

/** The proposal a Swap is about, or null when the slot has none that may be changed. */
export function swapTarget(state: ReviewState, key: SlotKey): PlannedSlot | null {
  const entry = state.plan?.slots.find((s) => slotKey(s.date, s.slot) === key)
  return entry && entry.source === 'planned' && entry.recipeId && !state.pinned[key] ? entry : null
}

/** "Thursday". */
export const weekdayName = (date: string): string => dayKeyLabel(date).split(' ')[0]

/** Every recipe that is in the week: proposed, staying, being replaced in this slot, or typed by name. */
export function weekDishes(state: ReviewState, key: SlotKey, data: ReviewData): Set<string> {
  const ids = new Set<string>()
  for (const s of state.plan?.slots ?? []) if (s.recipeId) ids.add(s.recipeId)
  for (const [k, meal] of data.existing) if (!state.opened[k] || k === key) for (const id of linkedOf(meal)) ids.add(id)
  const { startDate } = state.options
  for (const m of historyMeals(state, data)) if (m.date >= startDate && m.date <= weekEnd(startDate)) ids.add(m.recipeId)
  return ids
}

/**
 * The meal history as the week will be when the plan is applied, so that an idea that is like a
 * neighbouring dinner counts as less. The meal that is being replaced is not in it.
 */
function weekHistory(state: ReviewState, key: SlotKey, data: ReviewData): Map<string, RecipeUse> {
  const replaced = new Set<string>()
  for (const k of [key, ...Object.keys(state.opened)]) {
    const meal = data.existing.get(k)
    if (meal) for (const id of linkedOf(meal)) replaced.add(`${k.split('|')[0]}|${id}`)
  }
  const out = new Map<string, { lastDate: string | null; count: number; upcoming: string[] }>()
  for (const [id, use] of data.history ?? []) {
    out.set(id, { lastDate: use.lastDate, count: use.count, upcoming: use.upcoming.filter((d) => !replaced.has(`${d}|${id}`)) })
  }
  const add = (id: string, date: string) => {
    let use = out.get(id)
    if (!use) out.set(id, (use = { lastDate: null, count: 0, upcoming: [] }))
    use.upcoming.push(date)
  }
  for (const s of state.plan?.slots ?? []) if (s.recipeId && slotKey(s.date, s.slot) !== key) add(s.recipeId, s.date)
  for (const [k, meal] of data.existing) {
    if (k !== key && !state.opened[k]) for (const id of linkedOf(meal)) add(id, k.split('|')[0])
  }
  return out
}

function baseInput(state: ReviewState, key: SlotKey, data: ReviewData) {
  const entry = swapTarget(state, key)
  if (!entry) return null
  const today = data.today ?? entry.date
  const past = dayNumber(entry.date)! < dayNumber(today)!
  return {
    entry,
    past,
    input: {
      recipes: data.recipes,
      // A day that is over (the sheet's "past days") is not scored by what is in the pantry now.
      today: past ? entry.date : today,
      date: entry.date,
      slot: entry.slot,
      constraints: { ...constraintsOf(state, data), excludeRecipeIds: [...weekDishes(state, key, data)].sort() },
    },
  }
}

/** What `suggestMeals` is asked for the three ideas. `minuteOfDay` is the household's time, for tonight's dinner. */
export function otherIdeasInput(state: ReviewState, key: SlotKey, data: ReviewData, minuteOfDay: number): SuggestInput | null {
  const base = baseInput(state, key, data)
  if (!base) return null
  return {
    ...base.input,
    pantry: base.past ? [] : data.pantry,
    staples: base.past ? [] : data.staples,
    minuteOfDay,
    history: weekHistory(state, key, data),
    preferredCuisines: data.preferredCuisines,
    // Not among the excluded ids: the engine then says which of them would have fitted (noIdeasText).
    dismissedRecipeIds: data.putAside,
  }
}

/** What `suggestMeals` is asked for "Choose a recipe": every recipe the planner could put here, without a window. */
export function chooserInput(state: ReviewState, key: SlotKey, data: ReviewData): SuggestInput | null {
  const base = baseInput(state, key, data)
  if (!base) return null
  return { ...base.input, pantry: [], constraints: { ...base.input.constraints, noRepeatDays: 0 }, limit: data.recipes.length }
}

export interface SwapIdea {
  recipeId: string
  title: string
  reason: string
  toBuy: string | null
  /** "Ingredients not known." */
  notKnown: string | null
  /** For VoiceOver. */
  label: string
}

/** The ideas as the sheet shows them. Without a history, or for a past day, nothing is said about the past. */
export function swapIdeas(result: SuggestResult, input: SuggestInput, state: ReviewState, data: ReviewData): SwapIdea[] {
  const past = !!data.today && (input.date ?? input.today) < data.today
  return result.ideas.map((idea) => {
    const heard = { ...idea, sentences: heardSentences(idea.sentences, { history: data.history !== undefined && !past, rest: true }) }
    const notKnown = notKnownNote(state, data, idea.recipeId)
    return { recipeId: idea.recipeId, title: idea.title, reason: ideaReason(heard), toBuy: idea.toBuy, notKnown, label: ideaLabel(heard, notKnown) }
  })
}

/**
 * What the sheet says without an idea. The engine leaves out a dish that is planned soon before or after the day or was
 * put aside, and "Choose a recipe" lists it all the same, so "no other recipe fits" would be wrong then.
 */
export function noIdeasText(result: SuggestResult, where: string): string {
  if (result.error) return 'Could not look for other ideas.'
  const has = (code: string) => result.leftOut.some((l) => l.code === code)
  const why = [has('planned') ? 'planned for another day already' : null, has('dismissed') ? 'put aside' : null].filter(Boolean)
  return why.length > 0
    ? `The other recipes that fit ${where} are ${why.join(' or ')}. You can still choose one.`
    : `No other recipe fits ${where}.`
}

const FOOD_CODES: ReadonlySet<string> = new Set(['tag_excluded', 'include_tags', 'dietary_restriction', 'ingredient_excluded'])

export interface Choices {
  /** By title. */
  recipes: { recipeId: string; title: string }[]
  /** Recipes that the food settings leave out. */
  leftOut: number
}

export function choicesOf(result: SuggestResult): Choices {
  return {
    recipes: result.ideas
      .map((i) => ({ recipeId: i.recipeId, title: i.title }))
      .sort((a, b) => a.title.localeCompare(b.title) || a.recipeId.localeCompare(b.recipeId)),
    leftOut: result.leftOut.filter((l) => FOOD_CODES.has(l.code)).length,
  }
}

/** A last look before a choice goes into the plan, with the data as it is now. */
export function canChoose(state: ReviewState, key: SlotKey, recipeId: string, data: ReviewData): boolean {
  const entry = swapTarget(state, key)
  const recipe = data.recipes.find((r) => r.id === recipeId)
  if (!entry || !recipe || weekDishes(state, key, data).has(recipeId)) return false
  // With what the rows keep: the food rules are prepared once, not for each tap.
  return checkRecipe(recipe, entry.slot, entry.date, constraintsOf(state, data), data.ideaCache?.row).refused === null
}
