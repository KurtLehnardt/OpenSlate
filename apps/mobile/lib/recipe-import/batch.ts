/**
 * The recipes of one text that holds several (issue #532), between the list and
 * the review form. In memory only, like the single draft (draft.ts): nothing is
 * written anywhere until the user saves a recipe on the form.
 */
import { splitRecipeAsText, splitRecipeText, type RecipeSplit } from '@skylite/shared'
import { draftFromText, type ImportDraft } from './review'

export interface BatchItem {
  id: string
  title: string
  body: string
  /** The recipe that this one was saved as, or null while it is not saved. */
  savedId: string | null
}

export interface RecipeBatch {
  /** The whole text, for a person who says that it is one recipe after all. */
  text: string
  items: readonly BatchItem[]
  /** Text that belongs to no recipe, or ''. */
  other: string
  /** The text itself labels its recipes. False: the split is a guess that the person asked to see. */
  certain: boolean
  /** The recipes that the form opens one after the other. */
  queue: readonly string[]
}

let batch: RecipeBatch | null = null
let count = 0
const listeners = new Set<() => void>()

function set(next: RecipeBatch | null): void {
  batch = next
  for (const l of [...listeners]) l()
}

/** The batch as it is now; a new object after every change. */
export function getBatch(): RecipeBatch | null {
  return batch
}

export function subscribeBatch(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/**
 * Pasted or file text -> what the person sees first. Null: the text itself labels several recipes, and the list is
 * open. Otherwise the draft of one recipe with the whole text. A wrong guess then costs nothing: when the text looks
 * like several recipes, the draft says so and the form offers the list.
 */
export function receiveText(text: string): ImportDraft | null {
  const split = splitRecipeText(text)
  if (split?.certain) {
    open(text, split)
    return null
  }
  return { ...draftFromText(text), ...(split ? { several: { text, count: split.recipes.length } } : {}) }
}

/** Opens the list for a text that may hold several recipes. False, and nothing kept, when it can only be read as one. */
export function openBatch(text: string): boolean {
  const split = splitRecipeText(text)
  if (split) open(text, split)
  return split !== null
}

function open(text: string, split: RecipeSplit): void {
  // Ids are new for every text, so a form that is still open for an earlier text finds nothing here.
  count++
  set({
    text,
    items: split.recipes.map((r, i) => ({ id: `${count}-${i + 1}`, title: r.title, body: r.body, savedId: null })),
    other: split.other,
    certain: split.certain,
    queue: [],
  })
}

export function closeBatch(): void {
  set(null)
}

const find = (id: string | null | undefined) => batch?.items.find((i) => i.id === id)

/** The draft of one recipe for the review form, or null when the batch is gone. */
export function batchDraft(id: string | null | undefined): ImportDraft | null {
  const item = find(id)
  return item ? draftFromText(splitRecipeAsText(item)) : null
}

/** Sets the recipes that the form goes through. */
export function setQueue(ids: readonly string[]): void {
  if (batch) set({ ...batch, queue: [...ids] })
}

/** The place of a recipe in the queue ("2 of 3"), or null when it was opened alone. */
export function queuePlace(id: string | null | undefined): { place: number; of: number } | null {
  const at = batch && id ? batch.queue.indexOf(id) : -1
  return batch && at >= 0 && batch.queue.length > 1 ? { place: at + 1, of: batch.queue.length } : null
}

/** The recipe after this one in the queue that is not saved, or null at the end. */
export function nextInQueue(id: string | null | undefined): string | null {
  if (!batch || !id) return null
  const at = batch.queue.indexOf(id)
  if (at < 0) return null
  return batch.queue.slice(at + 1).find((next) => find(next)?.savedId === null) ?? null
}

export function markSaved(id: string, savedId: string): void {
  if (batch) set({ ...batch, items: batch.items.map((i) => (i.id === id ? { ...i, savedId } : i)) })
}

/** True when the form still holds the draft as it came, so leaving it loses nothing. */
export function sameAsDraft(
  draft: ImportDraft,
  form: { title: string; description: string; sourceUrl: string; ingredients: string; instructions: string; tags: readonly string[] }
): boolean {
  const tags = (list: readonly string[]) => [...new Set(list)].sort().join('\n')
  return (
    form.title === draft.title &&
    form.description === draft.description &&
    form.sourceUrl === (draft.sourceUrl ?? '') &&
    form.ingredients === draft.ingredients &&
    form.instructions === draft.instructions &&
    tags(form.tags) === tags(draft.tags)
  )
}

const quoted = (titles: readonly string[]): string => {
  const shown = titles.slice(0, 2).map((t) => `"${t}"`)
  const rest = titles.length - shown.length
  if (rest > 0) return `${shown.join(', ')} and ${rest} more`
  return shown.join(' and ')
}

/** The whole text as one recipe, for a person who says so. With nothing saved yet, the form offers the way back to the list. */
export function batchAsOne(): ImportDraft | null {
  if (!batch) return null
  const draft = draftFromText(batch.text)
  const untouched = batch.items.every((i) => i.savedId === null)
  return untouched ? { ...draft, several: { text: batch.text, count: batch.items.length } } : draft
}

/** The question before the list closes: what is lost, by name, and what is already saved. */
export function leaveQuestion(items: readonly BatchItem[], open: readonly BatchItem[]): { title: string; message: string } {
  const saved = items.filter((i) => i.savedId !== null).length
  const lost = `${quoted(open.map((i) => i.title))} ${open.length === 1 ? 'is' : 'are'} not saved. To get ${open.length === 1 ? 'it' : 'them'} later, import the text again.`
  const kept = saved === 0 ? '' : ` ${saved === 1 ? 'The recipe that you saved stays' : `The ${saved} recipes that you saved stay`}.`
  return { title: open.length === 1 ? 'Leave 1 recipe out?' : `Leave ${open.length} recipes out?`, message: lost + kept }
}
