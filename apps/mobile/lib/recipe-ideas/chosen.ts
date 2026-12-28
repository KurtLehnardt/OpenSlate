/**
 * "What can I make?" (docs/specs/recipe-ideas.md 5.2): the list of chosen ingredients, what the
 * pantry offers for it, the names that typing suggests, and how the ideas are shown.
 * Pure, apart from the one list that the recipe screen reads (`keepChosen`), which is memory only.
 */
import {
  ingredientStorageKey,
  isDietaryRestriction,
  isSectionHeader,
  MIN_PANTRY_ITEMS,
  normalizeTag,
  parseIngredientLine,
  type SuggestInput,
  type Suggestion,
} from '@skylite/shared'
import type { PantryItemRecord } from '../db/rows'
import { resolveMealPlanSettings } from '../meal-plan/settings'
import { getMealPreferences } from '../meal-prefs'
import { addDaysToKey } from '../meal-week'

/** What expires within this many days is chosen already when the pantry is opened. */
export const PRESELECT_DAYS = 3
/** The most ideas listed. */
export const MAX_IDEAS = 10
/** The most names suggested under the text field. */
export const MAX_NAME_SUGGESTIONS = 6

type PantryRow = Pick<PantryItemRecord, 'name' | 'expires_on' | 'is_staple'>

const keyOf = (name: string): string => ingredientStorageKey(name)

const stillGood = (item: PantryRow, today: string): boolean => item.expires_on === null || item.expires_on >= today

/** The pantry items that are worth choosing: not a staple, which counts as on hand anyway, and not expired. */
function choosable(items: readonly PantryRow[], staples: readonly string[], today: string): PantryRow[] {
  const always = new Set(staples.map(keyOf))
  return items.filter((i) => !i.is_staple && keyOf(i.name) !== '' && !always.has(keyOf(i.name)) && stillGood(i, today))
}

/** Whether the screen opens with the pantry (4.6): the same count as `suggestMeals` makes. */
export function pantryInUse(items: readonly PantryRow[], staples: readonly string[], today: string): boolean {
  const always = new Set(staples.map(keyOf))
  return items.filter((i) => keyOf(i.name) !== '' && !always.has(keyOf(i.name)) && stillGood(i, today)).length >= MIN_PANTRY_ITEMS
}

export interface PantryOffer {
  /** Expire within `PRESELECT_DAYS`: chosen when the pantry is opened. */
  soon: string[]
  /** Everything that can be chosen, the first to expire first, then by name. */
  all: string[]
}

export function pantryOffer(items: readonly PantryRow[], staples: readonly string[], today: string): PantryOffer {
  const until = addDaysToKey(today, PRESELECT_DAYS)
  const rows = choosable(items, staples, today).sort(
    (a, b) => (a.expires_on ?? '9999').localeCompare(b.expires_on ?? '9999') || a.name.localeCompare(b.name),
  )
  return { soon: rows.filter((i) => i.expires_on !== null && i.expires_on <= until).map((i) => i.name), all: rows.map((i) => i.name) }
}

/** `list` with `names` added at the end, each ingredient once. The same list when nothing is new. */
export function addChosen(list: readonly string[], names: readonly string[]): readonly string[] {
  const keys = new Set(list.map(keyOf))
  const added: string[] = []
  for (const name of names) {
    const key = keyOf(name)
    if (key === '' || keys.has(key)) continue
    keys.add(key)
    added.push(name.trim())
  }
  return added.length === 0 ? list : [...list, ...added]
}

export function removeChosen(list: readonly string[], name: string): string[] {
  const key = keyOf(name)
  return list.filter((n) => keyOf(n) !== key)
}

export function isChosen(list: readonly string[], name: string): boolean {
  const key = keyOf(name)
  return list.some((n) => keyOf(n) === key)
}

/**
 * What a person typed, as ingredient names: "eggs, 2 cups of spinach" gives "eggs" and "spinach".
 * An amount is not part of the name, or nothing would match it.
 */
export function typedNames(text: string): string[] {
  return text
    .split(/[,;\n]+/)
    .map((part) => {
      const typed = part.trim().replace(/\s+/g, ' ')
      return typed === '' ? '' : parseIngredientLine(typed).item.trim() || typed
    })
    .filter((n) => keyOf(n) !== '')
}

// --- the names that typing suggests -----------------------------------------------------------------------------

export interface KnownName {
  name: string
  /** How often the pantry and the recipes use it: the common ones come first. */
  uses: number
}

/** By storage key. */
export type KnownNames = Map<string, KnownName>

/**
 * The names of the pantry and of every recipe's ingredients. One line for each `next`, so that the
 * caller can work in small pieces. `lines` are the planner lines of the recipes.
 */
export function* knownNameSteps(pantry: readonly string[], lines: Iterable<string>, into: KnownNames): Generator<undefined, KnownNames, undefined> {
  const add = (name: string) => {
    const key = keyOf(name)
    if (key === '') return
    const known = into.get(key)
    if (known) known.uses++
    else into.set(key, { name: name.trim(), uses: 1 })
  }
  for (const name of pantry) add(name)
  for (const line of lines) {
    if (!isSectionHeader(line)) add(parseIngredientLine(line).item)
    yield
  }
  return into
}

/** Known names that have a word starting with what was typed, not chosen yet. Those that start with it first. */
export function suggestNames(known: KnownNames, typed: string, chosen: readonly string[]): string[] {
  const query = typed.slice(typed.lastIndexOf(',') + 1).trim().toLowerCase()
  if (query === '') return []
  const taken = new Set(chosen.map(keyOf))
  const found: Array<KnownName & { starts: boolean }> = []
  for (const [key, { name, uses }] of known) {
    const lower = name.toLowerCase()
    const starts = lower.startsWith(query)
    if (!taken.has(key) && (starts || lower.includes(` ${query}`))) found.push({ name, uses, starts })
  }
  found.sort((a, b) => Number(b.starts) - Number(a.starts) || b.uses - a.uses || a.name.localeCompare(b.name))
  return found.slice(0, MAX_NAME_SUGGESTIONS).map((f) => f.name)
}

// --- the ideas --------------------------------------------------------------------------------------------------

/**
 * The diets as they are stored. `getMealPreferences` drops a diet it does not know; here it stays in, because the
 * engine then says that nothing is enforced for it, and a person has to hear that.
 */
function dietsToEnforce(settings: unknown, known: readonly string[]): readonly string[] {
  const object = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
  const root = object(settings)
  const raw = object(root.meal_preferences).dietary_restrictions ?? root.meal_dietary_restrictions
  if (raw === undefined || raw === null) return known
  const list = typeof raw === 'string' ? [raw] : raw
  // Not a list at all: handed on as it is, so that the engine warns.
  if (!Array.isArray(list)) return known.length > 0 ? known : (raw as never)
  return [...known, ...list.filter((r) => !isDietaryRestriction(normalizeTag(r))).map(String)]
}

/**
 * What of the household's settings decides the ideas. The allergies and diets are those that Plan my week reads, and
 * they always apply.
 */
export function ideaRules(settings: unknown): { constraints: SuggestInput['constraints']; cuisines: string[]; staples: string[] } {
  const plan = resolveMealPlanSettings(settings)
  const prefs = getMealPreferences(settings)
  return {
    constraints: {
      includeTags: plan.diet,
      excludeTags: plan.excludeTags,
      excludeIngredients: plan.excludeIngredients,
      dietaryRestrictions: dietsToEnforce(settings, prefs.dietaryRestrictions) as string[],
      noRepeatDays: plan.noRepeatDays,
    },
    cuisines: prefs.cuisines,
    staples: plan.staples,
  }
}

export interface IdeaGroup {
  key: 'ready' | 'few' | 'more'
  title: string
  ideas: Suggestion[]
}

/**
 * "Ready to cook", "1 to 3 things to buy", "More to buy", in the order of the ideas. A recipe with
 * a line that nobody could read is never called ready.
 */
export function ideaGroups(ideas: readonly Suggestion[]): IdeaGroup[] {
  const groups: IdeaGroup[] = [
    { key: 'ready', title: 'Ready to cook', ideas: [] },
    { key: 'few', title: '1 to 3 things to buy', ideas: [] },
    { key: 'more', title: 'More to buy', ideas: [] },
  ]
  for (const idea of ideas) {
    const missing = idea.missing.length
    groups[missing === 0 && idea.unreadable === 0 ? 0 : missing <= 3 ? 1 : 2].ideas.push(idea)
  }
  return groups.filter((g) => g.ideas.length > 0)
}

/** "Chicken" as it reads inside a sentence; "BBQ" stays. */
const inSentence = (name: string): string =>
  name
    .split(' ')
    .map((w) => (w.slice(1) === w.slice(1).toLowerCase() ? w.toLowerCase() : w))
    .join(' ')

/** The lines under one idea. */
export function ideaLines(idea: Suggestion): string[] {
  const lines: string[] = []
  if (idea.sentences.length > 0) lines.push(idea.sentences.map((s) => s.text).join(' '))
  if (idea.toBuy !== null) lines.push(idea.toBuy)
  // Only what is still to buy: with chicken thighs in the pantry, "chicken" being close to them says nothing.
  for (const { chosen, ingredient } of idea.closeMatches) {
    if (idea.missing.includes(ingredient)) lines.push(`Needs ${inSentence(ingredient)}. You said ${inSentence(chosen)}.`)
  }
  if (idea.unreadable > 0 && idea.missing.length === 0) lines.push('Check the ingredients: not every line could be read.')
  return lines
}

/** What a list of ideas was made from. */
export interface MadeFrom<R extends { id: string }> {
  /** The tap on "Show ideas". */
  asked: unknown
  /** The food settings, cuisines and staples, as text. */
  rulesKey: string
  recipes: readonly R[]
}

/**
 * What of a list may stay on screen while the ideas are worked out again: nothing after another tap
 * or other food settings (an allergy must not wait), and no recipe that changed or is gone. A recipe
 * is unchanged when the query kept its object.
 */
export function stillValid<R extends { id: string }>(ideas: readonly Suggestion[], made: MadeFrom<R>, now: MadeFrom<R>): Suggestion[] | null {
  if (made.asked !== now.asked || made.rulesKey !== now.rulesKey) return null
  const current = new Map(now.recipes.map((r) => [r.id, r]))
  const before = new Map(made.recipes.map((r) => [r.id, r]))
  return ideas.filter((i) => current.get(i.recipeId) === before.get(i.recipeId))
}

// --- the recipe screen ------------------------------------------------------------------------------------------

let kept: readonly string[] = []

/** The chosen ingredients, for a recipe opened from the ideas: it counts them as on hand. Memory only. */
export function keepChosen(names: readonly string[]): void {
  kept = [...names]
}

export function keptChosen(): readonly string[] {
  return kept
}
