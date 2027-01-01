/**
 * What an AI service found in a document (#183), as rows for the review of the event import: events become its usual rows,
 * and chores and list items are the "extras" beside them. Pure; the repositories are passed in. Nothing is ticked at first:
 * the document and the answer are a stranger's words, so a parent ticks each one. Nothing is saved before Add.
 */
import type { Extraction } from '../ai/extract'
import type { Repos } from '../db/repos/types'
import { GROCERIES_LIST_NAME } from '../list-types'
import { shiftWallClock } from '../recurrence'
import { DEFAULT_DURATION_MINUTES, addLabel, type ReviewItem } from './review'
import type { SkippedLine } from './types'

export interface ExtraItem {
  id: string
  kind: 'task' | 'list_item'
  title: string
  /** The day of a chore, YYYY-MM-DD, or null. */
  due: string | null
  checked: boolean
  warnings: string[]
}

export interface FoundReview {
  items: ReviewItem[]
  extras: ExtraItem[]
  skipped: SkippedLine[]
  /** The days the duplicate check reads. */
  days: string[]
}

export function reviewOfSuggestions({ suggestions, unplaced }: Extraction): FoundReview {
  const items: ReviewItem[] = []
  const extras: ExtraItem[] = []
  suggestions.forEach((s, i) => {
    const id = `found-${i}`
    if (s.type === 'event') {
      const end = s.end ?? shiftWallClock(s.start, DEFAULT_DURATION_MINUTES * 60_000)
      const values = { title: s.title, start_time: s.start, end_time: end, all_day: s.allDay, location: s.place }
      // `userChecked`: the duplicate check must not tick it. Only a person does.
      items.push({ id, values, checked: false, userChecked: true, duplicate: false, warnings: s.warnings, source: s.title })
    } else {
      extras.push({ id, kind: s.type, title: s.title, due: s.type === 'task' ? s.due : null, checked: false, warnings: s.type === 'task' ? s.warnings : [] })
    }
  })
  return {
    items,
    extras,
    skipped: unplaced.map(({ title, reason }) => ({ line: title, reason })),
    days: [...new Set(items.map((i) => i.values.start_time.slice(0, 10)))].sort(),
  }
}

const titled = (e: ExtraItem) => e.title.trim() !== ''

export const toggleExtra = (extras: readonly ExtraItem[], id: string): ExtraItem[] => extras.map((e) => (e.id === id ? { ...e, checked: titled(e) && !e.checked } : e))
/** A row without a title cannot be ticked. */
export const renameExtra = (extras: readonly ExtraItem[], id: string, title: string): ExtraItem[] =>
  extras.map((e) => (e.id === id ? { ...e, title, checked: e.checked && title.trim() !== '' } : e))
export const setAllExtras = (extras: readonly ExtraItem[], checked: boolean): ExtraItem[] => extras.map((e) => ({ ...e, checked: checked && titled(e) }))
export const selectedExtras = (extras: readonly ExtraItem[]): ExtraItem[] => extras.filter((e) => e.checked && titled(e))

const counted = (n: number, one: string, many: string) => (n === 0 ? [] : [`${n} ${n === 1 ? one : many}`])
/** "2 events, 1 chore, 3 list items". */
export const countWords = (events: number, extras: readonly Pick<ExtraItem, 'kind'>[]): string => {
  const tasks = extras.filter((e) => e.kind === 'task').length
  return [...counted(events, 'event', 'events'), ...counted(tasks, 'chore', 'chores'), ...counted(extras.length - tasks, 'list item', 'list items')].join(', ')
}

/** The Add button. Without any chore or list item in the review it says what it always said. */
export function addAllLabel(events: number, chosenExtras: number, anyExtras: boolean): string {
  if (!anyExtras) return addLabel(events)
  const n = events + chosenExtras
  return n === 0 ? 'Add' : n === 1 ? 'Add 1 item' : `Add ${n} items`
}

export type ExtraRef = { kind: 'task' | 'list_item'; id: string } | { kind: 'list'; id: string }

type Writers = Pick<Repos, 'tasks' | 'lists' | 'listItems'>

export interface ExtraTarget {
  householdId: string
  /** Who the chores are for. */
  memberIds: readonly string[]
  /** The list for the list items. Null makes a shopping list with the usual name. */
  listId: string | null
}

/**
 * Saves the ticked chores and list items. Call it in one transaction, so that all of them are saved or none. A chore gets
 * no stars: a document does not decide what a chore is worth.
 */
export async function addExtras(r: Writers, extras: readonly ExtraItem[], { householdId, memberIds, listId }: ExtraTarget): Promise<ExtraRef[]> {
  const refs: ExtraRef[] = []
  const chosen = selectedExtras(extras)
  for (const { kind, title, due } of chosen) {
    if (kind !== 'task') continue
    const task = await r.tasks.create({ household_id: householdId, title: title.trim(), due_date: due, star_value: 0, memberIds: [...memberIds] })
    refs.push({ kind: 'task', id: task.id })
  }
  const things = chosen.filter((e) => e.kind === 'list_item')
  if (things.length === 0) return refs
  let target = listId
  if (target === null) {
    target = (await r.lists.create({ household_id: householdId, name: GROCERIES_LIST_NAME, list_type: 'shopping' })).id
    refs.push({ kind: 'list', id: target })
  }
  for (const { title } of things) refs.push({ kind: 'list_item', id: (await r.listItems.create({ list_id: target, text: title.trim() })).id })
  return refs
}

/** Takes away exactly what addExtras made. A list it made stays when somebody has put something else on it since. */
export async function undoExtras(r: Writers, refs: readonly ExtraRef[]): Promise<void> {
  for (const { kind, id } of refs) {
    if (kind === 'task') await r.tasks.remove(id)
    if (kind === 'list_item') await r.listItems.remove(id)
  }
  for (const { kind, id } of refs) if (kind === 'list' && (await r.listItems.list(id)).length === 0) await r.lists.remove(id)
}
