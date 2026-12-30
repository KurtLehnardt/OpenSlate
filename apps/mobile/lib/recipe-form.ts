import { canonicalUnit, isSectionHeader, normalizeIngredientName, parseIngredientLine, type RecipeIngredient } from '@skylite/shared'
import { recipeImageFileNameOf } from './recipe-image'

/** One entry per non-empty line; surrounding whitespace trimmed. */
export function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
}

/** Free-text ingredient lines -> stored ingredients (the whole line is the item). */
export function ingredientsFromText(text: string): RecipeIngredient[] {
  return splitLines(text).map((item) => ({ item, quantity: '', unit: '' }))
}

/** Stored ingredients -> one editable line each ("2 cups flour"). */
export function ingredientsToText(ingredients: readonly RecipeIngredient[]): string {
  return ingredients
    .map((i) => [i.quantity, i.unit, i.item].filter(Boolean).join(' '))
    .filter(Boolean)
    .join('\n')
}

// ---------------------------------------------------------------------------
// Ingredients as they are stored (issue #528)
// ---------------------------------------------------------------------------

/** One entry of `recipes.ingredients`. The app writes `RecipeIngredient`; a damaged backup or another version can hold anything. */
export interface StoredIngredient {
  /** The entry as it is stored. */
  entry: unknown
  /** Its lines as the planner reads them ("2 cups flour"), usually one. */
  lines: string[]
  /** Text elsewhere in the entry. The food rules must see it. It is no ingredient to buy. */
  unreadText: readonly string[]
  /**
   * A quantity or unit with words that are no unit. It is in the line too, but the food rules must also see it by itself:
   * the unit "peanut" before "free range eggs" would read as "peanut free".
   */
  amountWords: readonly string[]
  /**
   * False when the entry has no text where the ingredient belongs, or holds more than texts: in `{ allergens: { peanut:
   * true } }` the food is the name of a field. What was found is not all that the entry says, so a person must look.
   */
  readable: boolean
}

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''

const NONE: readonly string[] = []

/** Every text inside a value, each by itself: "peanut" and "free range eggs" joined would read as "peanut free". */
function textsIn(value: unknown): string[] {
  const out: string[] = []
  const left = [value]
  while (left.length > 0) {
    const next = left.pop()
    // One by one: a call with very many arguments throws.
    if (typeof next === 'string') for (const line of splitLines(next)) out.push(line)
    else if (typeof next === 'object' && next !== null) for (const inner of Object.values(next).reverse()) left.push(inner)
  }
  return out
}

const amountText = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' && v !== 0 ? String(v) : '')

/** The answers of `isAmount`: every ingredient asks, and nearly all have one of a few units. */
const amounts = new Map<string, boolean>()

/** True for "2", "1/2", "cups" and "8 fl oz", and false for "large" and "peanut". */
function isAmount(text: string): boolean {
  let known = amounts.get(text)
  if (known === undefined) {
    known = !/\p{L}/u.test(text) || canonicalUnit(text.replace(/^[^\p{L}]+/u, '')) !== null
    if (amounts.size >= 500) amounts.clear()
    amounts.set(text, known)
  }
  return known
}

function readEntry(entry: unknown): StoredIngredient {
  if (typeof entry === 'string') return { entry, lines: isText(entry) ? [entry] : [], unreadText: NONE, amountWords: NONE, readable: isText(entry) }
  const fields = (entry ?? {}) as Record<string, unknown>
  const { item } = fields
  if (typeof item !== 'string') return { entry, lines: [], unreadText: textsIn(entry), amountWords: NONE, readable: false }
  const text = ingredientsToText([{ item, quantity: amountText(fields.quantity), unit: amountText(fields.unit) }])
  // Every ingredient of every recipe comes by here for each calculation, so a healthy one makes no lists that stay empty.
  let unreadText = NONE
  let amountWords = NONE
  let readable = isText(item)
  for (const key in fields) {
    if (key === 'item') continue
    const value = fields[key]
    const ofAmount = key === 'quantity' || key === 'unit'
    if (typeof value !== 'string' && value != null && !(ofAmount && typeof value === 'number')) readable = false
    if (!ofAmount || typeof value !== 'string') unreadText = [...unreadText, ...textsIn(value)]
    else if (!isAmount(value)) amountWords = [...amountWords, ...splitLines(value)]
  }
  return { entry, lines: isText(item) && !text.includes('\n') ? [text] : text.split('\n').filter(isText), unreadText, amountWords, readable }
}

/**
 * The one reader of stored ingredients: the planner, the suggestions, the recipe screen and the form all ask here, so
 * that none of them passes over an entry that another one warns of. Something that is no list counts as one entry that
 * cannot be read.
 */
export function readIngredients(stored: unknown): StoredIngredient[] {
  return Array.isArray(stored) ? Array.from(stored as unknown[], readEntry) : [{ entry: stored, lines: [], unreadText: textsIn(stored), amountWords: NONE, readable: false }]
}

/** What a copied recipe has in place of a word that the family's AI service could not read (lib/ai/payload.ts asks for it). */
export const UNREAD_WORD = '[?]'

/**
 * True when all that the entry says is known. Whoever judges a recipe by its ingredients asks this and not `readable`:
 * a line with an unread word is text, so it is stored, shown and changed as it is, but the word can be a food.
 */
export const isWhole = ({ readable, lines, unreadText }: StoredIngredient): boolean =>
  readable && ![...lines, ...unreadText].some((text) => text.includes(UNREAD_WORD))

/** How many entries are not known in full. */
export const unreadableEntries = (stored: unknown): number => readIngredients(stored).filter((e) => !isWhole(e)).length

/** At least one ingredient can be read, and there is no entry that cannot, or only in part. */
export function ingredientsKnown(recipe: { ingredients: unknown }): boolean {
  const read = readIngredients(recipe.ingredients)
  if (!read.every(isWhole)) return false
  return read.some((e) => e.lines.some((line) => !isSectionHeader(line) && normalizeIngredientName(parseIngredientLine(line).item) !== ''))
}

/** True when an entry names something to buy, also when what stands beside it cannot be read. */
export const hasItem = ({ entry }: StoredIngredient): boolean => isText(entry) || isText((entry as { item?: unknown } | null | undefined)?.item)

/** An entry as the recipe screen shows it, with all the text that was found in it. */
export function shownIngredient({ lines, unreadText, readable }: StoredIngredient): string {
  if (readable) return lines.join('\n') + (unreadText.length > 0 ? ` (${unreadText.join(', ')})` : '')
  const found = [...lines, ...unreadText]
  return found.length > 0 ? `Could not be read: ${found.join(', ')}` : 'This line could not be read.'
}

/** An entry that the form cannot hold as text, and the line that stands for it there. */
export interface KeptIngredient {
  line: string
  entry: unknown
}

/**
 * The text of the form for stored ingredients. An entry that is more than its line is kept beside it, so that Save can
 * put it back. All its text is in the line, so that the food rules still see it when a person changes the line. One that
 * cannot be read shows what is stored: a person can correct the line or delete it.
 */
export function ingredientsToForm(stored: unknown): { text: string; kept: KeptIngredient[] } {
  const kept: KeptIngredient[] = []
  const lines = readIngredients(stored).flatMap((e) => {
    if (e.readable && e.unreadText.length === 0 && (e.amountWords.length === 0 || e.lines.length !== 1)) return e.lines
    const line = e.readable && e.lines.length === 1 ? shownIngredient(e).trim() : `Could not be read: ${JSON.stringify(e.entry)}`
    kept.push({ line, entry: e.entry })
    return [line]
  })
  return { text: lines.join('\n'), kept }
}

/** What the form stores: a line that stands for a kept entry and was not changed is that entry again. */
export function ingredientsFromForm(text: string, kept: readonly KeptIngredient[]): unknown[] {
  const left = [...kept]
  return ingredientsFromText(text).map((ingredient) => {
    const at = left.findIndex((k) => k.line === ingredient.item)
    return at < 0 ? ingredient : left.splice(at, 1)[0].entry
  })
}

// ---------------------------------------------------------------------------
// Recipe photo (issue #170)
// ---------------------------------------------------------------------------

/**
 * What the form holds for the recipe's picture. Nothing is copied or deleted
 * until Save: picking only keeps the shrunk cache copy, removing only marks it.
 */
export interface RecipePhotoState {
  /** recipes.image_url when the form opened (null for a new recipe). */
  original: string | null
  /** The shrunk copy the user picked (a cache uri), not saved yet. */
  picked: string | null
  /** The user removed the recipe's saved picture. */
  removed: boolean
}

export function initialPhotoState(original: string | null | undefined): RecipePhotoState {
  return { original: original ?? null, picked: null, removed: false }
}

/** A picked picture replaces whatever was there, including an earlier pick. */
export function photoAfterPick(state: RecipePhotoState, uri: string): RecipePhotoState {
  return { ...state, picked: uri, removed: false }
}

/**
 * Remove the picture. A pick that was never saved is simply dropped (the
 * saved picture, if any, comes back into view); only a saved picture is marked removed.
 */
export function photoAfterRemove(state: RecipePhotoState): RecipePhotoState {
  if (state.picked) return { ...state, picked: null }
  return recipeImageFileNameOf(state.original) ? { ...state, removed: true } : state
}

export type PhotoView = { kind: 'none' } | { kind: 'picked'; uri: string } | { kind: 'stored'; name: string }

/** What the form shows now. */
export function photoView(state: RecipePhotoState): PhotoView {
  if (state.picked) return { kind: 'picked', uri: state.picked }
  const name = state.removed ? null : recipeImageFileNameOf(state.original)
  return name ? { kind: 'stored', name } : { kind: 'none' }
}

/** The button text: Add photo with none, Change photo otherwise. */
export function photoButtonLabel(state: RecipePhotoState): 'Add photo' | 'Change photo' {
  return photoView(state).kind === 'none' ? 'Add photo' : 'Change photo'
}

/** Whether Remove photo is offered. */
export function canRemovePhoto(state: RecipePhotoState): boolean {
  return photoView(state).kind !== 'none'
}

export interface PhotoSavePlan {
  /** Shrunk cache copy to copy into recipe-images/ before the row is written, or null. */
  store: string | null
  /** 'keep' leaves image_url alone, 'clear' writes null, 'set' writes the new file value (buildRecipeImageValue of the stored name). */
  write: 'keep' | 'clear' | 'set'
  /** The saved file value to move to the trash once the row is written, or null. */
  release: string | null
}

/**
 * What Save does with the picture. An untouched form leaves the column alone
 * (so an old value this app cannot show is never rewritten). The replaced or
 * removed picture is released only after the row is written.
 */
export function planPhotoSave(state: RecipePhotoState): PhotoSavePlan {
  const savedFile = recipeImageFileNameOf(state.original) ? state.original : null
  if (state.picked) return { store: state.picked, write: 'set', release: savedFile }
  if (state.removed) return { store: null, write: 'clear', release: savedFile }
  return { store: null, write: 'keep', release: null }
}

/** True when the picture would change on Save. */
export function photoChanged(state: RecipePhotoState): boolean {
  return planPhotoSave(state).write !== 'keep'
}
