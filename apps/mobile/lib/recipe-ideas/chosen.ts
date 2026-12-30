/**
 * "What can I make?" (docs/specs/recipe-ideas.md 5.2): the list of chosen ingredients, what the
 * pantry offers for it, the names that typing suggests, and how the ideas are shown.
 * Pure, apart from the one list that the recipe screen reads (`keepChosen`), which is memory only.
 */
import {
  dietaryRules,
  ingredientStorageKey,
  isSectionHeader,
  MIN_PANTRY_ITEMS,
  parseIngredientLine,
  type SuggestInput,
  type SuggestResult,
  type Suggestion,
} from '@skylite/shared'
import type { PantryItemRecord } from '../db/rows'
import { MAX_PANTRY_NAME } from '../db/repos/pantry'
import { addDaysToKey } from '../meal-week'
import { withoutLeftovers } from './leftovers'
import { ideaReason } from './words'

/** What expires within this many days is chosen already when the pantry is opened. */
export const PRESELECT_DAYS = 3
/** The most ideas listed. */
export const MAX_IDEAS = 10
/** The most names suggested under the text field. */
export const MAX_NAME_SUGGESTIONS = 6

type PantryRow = Pick<PantryItemRecord, 'name' | 'expires_on' | 'is_staple' | 'category'>

/** Two names with the same key are the same ingredient. */
export const chosenKey = (name: string): string => ingredientStorageKey(name)
const keyOf = chosenKey

const stillGood = (item: PantryRow, today: string): boolean => item.expires_on === null || item.expires_on >= today

/** The pantry items that are worth choosing: no leftovers, which are no ingredient, no staple, which counts as on hand anyway, and not expired. */
function choosable(items: readonly PantryRow[], staples: readonly string[], today: string): PantryRow[] {
  const always = new Set(staples.map(keyOf))
  return withoutLeftovers(items).filter((i) => !i.is_staple && keyOf(i.name) !== '' && !always.has(keyOf(i.name)) && stillGood(i, today))
}

/** Whether the screen opens with the pantry (4.6): the same count as `suggestMeals` makes, so no staples. */
export function pantryInUse(items: readonly PantryRow[], staples: readonly string[], today: string): boolean {
  const always = new Set(staples.map(keyOf))
  return choosable(items, [...always], today).length >= MIN_PANTRY_ITEMS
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

/**
 * `list` without the chips that came from the pantry (`fromPantry`, by key) and are now expired or gone from it.
 * A wall that is left open must not go on saying "Ready to cook". What a person typed stays. The same list when
 * nothing is dropped.
 */
export function dropGone(list: readonly string[], fromPantry: ReadonlySet<string>, items: readonly PantryRow[], today: string): readonly string[] {
  const there = new Set(withoutLeftovers(items).filter((i) => stillGood(i, today)).map((i) => keyOf(i.name)))
  const kept = list.filter((name) => !fromPantry.has(keyOf(name)) || there.has(keyOf(name)))
  return kept.length === list.length ? list : kept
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

/** What a person typed, part by part, each with its amount taken off: an amount is not part of the name, or nothing would match it. */
function typedParts(text: string, known?: KnownNames): string[] {
  const item = (typed: string): string => parseIngredientLine(typed).item.trim() || typed
  const names = (part: string): string[] => {
    const typed = part.trim().replace(/\s+/g, ' ')
    if (typed === '') return []
    const name = item(typed)
    // "eggs and spinach" is two ingredients when both are known and the whole is not. Split before
    // the amounts are taken off, which drops an "&".
    const both = typed.split(/ (?:and|&) /i).map(item)
    if (both.length > 1 && known && !known.has(keyOf(name)) && both.every((n) => known.has(keyOf(n)))) return both
    return [name]
  }
  return text.split(/[,;\n]+/).flatMap(names)
}

const usable = (name: string): boolean => keyOf(name) !== '' && name.length <= MAX_PANTRY_NAME

/** What a person typed, as ingredient names: "eggs, 2 cups of spinach" gives "eggs" and "spinach". */
export function typedNames(text: string, known?: KnownNames): string[] {
  return typedParts(text, known).filter(usable)
}

/** Why what was typed cannot be taken, or null. Text with such a part stays in the field. */
export function typedProblem(text: string): string | null {
  const parts = typedParts(text)
  if (parts.some((name) => name.length > MAX_PANTRY_NAME)) return `That name is too long. Keep it to ${MAX_PANTRY_NAME} characters or fewer.`
  return parts.length > 0 && !parts.some(usable) ? 'No food name in that. Type one, for example "eggs".' : null
}

// --- the names that typing suggests -----------------------------------------------------------------------------

export interface KnownName {
  name: string
  /** How often the pantry and the recipes use it: the common ones come first. */
  uses: number
}

/** By storage key. */
export type KnownNames = Map<string, KnownName>

const nameInLine = (line: string): string | null => (isSectionHeader(line) ? null : parseIngredientLine(line).item)

/**
 * The names of the pantry and of every recipe's ingredients. One line for each `next`, so that the
 * caller can work in small pieces. `lines` are the planner lines of the recipes. `nameOf` reads one
 * line (null for a heading): the hook gives the engine's reader, which keeps what it has read.
 */
export function* knownNameSteps(
  pantry: readonly string[],
  lines: Iterable<string>,
  into: KnownNames,
  nameOf: (line: string) => string | null = nameInLine,
): Generator<undefined, KnownNames, undefined> {
  const add = (name: string) => {
    const key = keyOf(name)
    if (key === '') return
    const known = into.get(key)
    if (known) known.uses++
    else into.set(key, { name: name.trim(), uses: 1 })
  }
  for (const name of pantry) add(name)
  for (const line of lines) {
    const name = nameOf(line)
    if (name !== null) add(name)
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
 * The calculation that says which chosen ingredients the food settings leave out themselves (somebody
 * with a shellfish allergy chose "shrimp"): each name as a recipe of that one line. Tag rules say
 * nothing about a food, so only the foods to leave out and the diets count.
 */
export function foodCheck(chosen: readonly string[], constraints: SuggestInput['constraints'], today: string): SuggestInput {
  const { excludeIngredients, dietaryRestrictions } = constraints
  // A diet that asks for a tag would leave out every name for the lack of it.
  const tags = dietaryRules(dietaryRestrictions).includeTags
  return {
    recipes: chosen.map((name, i) => ({ id: String(i), title: name, ingredients: [name], tags: [...tags], updatedAt: name })),
    pantry: [],
    today,
    constraints: { excludeIngredients, dietaryRestrictions },
    anyMeal: true,
  }
}

/** The names that `foodCheck` found left out, in the order they were chosen. */
export function leftOutFoods(chosen: readonly string[], result: Pick<SuggestResult, 'leftOut'>): string[] {
  const out = new Set(result.leftOut.filter((l) => l.code === 'ingredient_excluded' || l.code === 'dietary_restriction').map((l) => l.recipeId))
  return chosen.filter((_, i) => out.has(String(i)))
}

export function leftOutText(names: readonly string[]): string {
  const list = names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return `${list.charAt(0).toUpperCase()}${list.slice(1)} ${names.length === 1 ? 'is' : 'are'} left out by your food settings.`
}

export interface IdeaGroup {
  key: 'ready' | 'check' | 'few' | 'more'
  title: string
  ideas: Suggestion[]
}

/** Every line could be read and is on hand. "½" or "to taste" is not on hand, although there is nothing to buy for it. */
const allThere = (idea: Suggestion): boolean => idea.unreadable === 0 && (!idea.stock || idea.stock.have >= idea.stock.total)

/**
 * "Ready to cook", "Check first", "1 to 3 things to buy", "More to buy", in the order of the ideas. The second
 * holds the recipes with nothing to buy that are not ready all the same: a line that nobody could read, or that is not
 * on hand.
 */
export function ideaGroups(ideas: readonly Suggestion[]): IdeaGroup[] {
  const groups: IdeaGroup[] = [
    { key: 'ready', title: 'Ready to cook', ideas: [] },
    { key: 'check', title: 'Check first', ideas: [] },
    { key: 'few', title: '1 to 3 things to buy', ideas: [] },
    { key: 'more', title: 'More to buy', ideas: [] },
  ]
  for (const idea of ideas) {
    const missing = idea.missing.length
    groups[missing === 0 ? (allThere(idea) ? 0 : 1) : missing <= 3 ? 2 : 3].ideas.push(idea)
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
  if (idea.sentences.length > 0) lines.push(ideaReason(idea))
  if (idea.toBuy !== null) lines.push(idea.toBuy)
  // Only what is still to buy: with chicken thighs in the pantry, "chicken" being close to them says nothing.
  for (const { chosen, ingredient } of idea.closeMatches) {
    if (idea.missing.includes(ingredient)) lines.push(`Needs ${inSentence(ingredient)}. You said ${inSentence(chosen)}.`)
  }
  // Said also with something to buy: that list may be short of a line, and the food rules could not look at it.
  if (idea.unreadable > 0) lines.push('Not every line could be read.')
  else if (idea.missing.length === 0 && !allThere(idea)) lines.push('Not every ingredient is on hand.')
  return lines
}

/** Said when a recipe that somebody put aside may be the reason that there is less, or nothing, to list. */
export const PUT_ASIDE_TEXT = 'Recipes set to "Never suggest" or "Not tonight" are not listed.'

/**
 * What is said when no recipe is listed for what was chosen. `planned` and `putAside`: some recipes are left out because
 * they are planned in the coming days, or because somebody put them aside, so one of those may use what was chosen.
 */
export function nothingText(empty: 'not_chosen' | 'none_left' | 'dismissed', left: { planned: boolean; putAside: boolean }): string[] {
  const lines = [
    empty === 'not_chosen'
      ? 'None of your recipes uses these.'
      : left.putAside
        ? 'No recipe to list.'
        : 'No recipe to list: what is left is planned already or does not fit the food settings.',
  ]
  if (left.planned && (empty === 'not_chosen' || left.putAside)) lines.push('Recipes planned in the coming days are not listed.')
  if (left.putAside) lines.push(PUT_ASIDE_TEXT)
  return lines
}

/** What a list of ideas was made from. */
export interface MadeFrom<R extends { id: string }> {
  /** The tap on "Show ideas". */
  asked: unknown
  /** The food settings, cuisines and staples, as text. */
  rulesKey: string
  recipes: readonly R[]
  /** Recipes that are not to be listed now: "Never suggest" and "Not tonight". */
  away?: readonly string[]
}

/**
 * What of a list may stay on screen while the ideas are worked out again: nothing after another tap
 * or other food settings (an allergy must not wait), and no recipe that changed, is gone or was put aside. A recipe
 * is unchanged when the query kept its object.
 */
export function stillValid<R extends { id: string }>(ideas: readonly Suggestion[], made: MadeFrom<R>, now: MadeFrom<R>): Suggestion[] | null {
  if (made.asked !== now.asked || made.rulesKey !== now.rulesKey) return null
  const current = new Map(now.recipes.map((r) => [r.id, r]))
  const before = new Map(made.recipes.map((r) => [r.id, r]))
  return ideas.filter((i) => current.get(i.recipeId) === before.get(i.recipeId) && !now.away?.includes(i.recipeId))
}

/**
 * Whether a list that starts at `y` is below what the screen shows, so that nobody would see it: the
 * scroll view shows `height` from `offset`. Room for two rows counts as seen.
 */
export const startsBelow = (y: number, view: { offset: number; height: number }, row: number): boolean =>
  view.height > 0 && y > view.offset + view.height - 2 * row

/** What VoiceOver says when the list is there. */
export const foundText = (count: number): string => (count === 0 ? 'No recipes to list.' : `${count} ${count === 1 ? 'recipe' : 'recipes'} listed below.`)

// --- the recipe screen ------------------------------------------------------------------------------------------

let kept: readonly string[] = []
let keptOut: readonly string[] = []

/**
 * The chosen ingredients, for a recipe opened from the ideas: it counts them as on hand, and `missing` ("You said you
 * don't have") as not. Memory only.
 */
export function keepChosen(names: readonly string[], missing: readonly string[] = []): void {
  kept = [...names]
  keptOut = [...missing]
}

export function keptMissing(): readonly string[] {
  return keptOut
}

export function keptChosen(): readonly string[] {
  return kept
}
