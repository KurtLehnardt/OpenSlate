/**
 * The state behind the review screen: the candidates as editable rows, which are
 * ticked, which are already on the calendar. Pure; the screen holds the array
 * and calls these to make the next one.
 */
import type { ImportCandidate } from './types'

/** What the event form shows and saves for one event. */
export interface ReviewValues {
  title: string
  /** Wall-clock 'YYYY-MM-DDTHH:mm:ss' in the household's zone. */
  start_time: string
  end_time?: string | null
  all_day?: boolean | null
  location?: string | null
  description?: string | null
  member_id?: string | null
  memberIds?: string[] | null
  color_override?: string | null
  recurrence_rule?: string | null
  reminder_minutes?: number | null
}

export interface ReviewItem {
  id: string
  values: ReviewValues
  checked: boolean
  /** The same title and start are already on the calendar. */
  duplicate: boolean
  warnings: string[]
  /** The text the event was read from. */
  source: string
}

/** What the duplicate check needs to know about an event that already exists. */
export interface ExistingEvent {
  title: string
  start_time: string
}

export function duplicateKey(title: string, startTime: string): string {
  return `${title.toLowerCase().replace(/\s+/g, ' ').trim()}|${startTime}`
}

export function existingKeys(events: readonly ExistingEvent[]): Set<string> {
  return new Set(events.map((e) => duplicateKey(e.title, e.start_time)))
}

/** The wall-clock values for a candidate: an all-day event runs the whole day, or days. */
export function candidateToValues(c: ImportCandidate): ReviewValues {
  if (c.allDay || !c.startTime) {
    return {
      title: c.title,
      start_time: `${c.date}T00:00:00`,
      end_time: `${c.endDate ?? c.date}T23:59:59`,
      all_day: true,
      location: c.location,
    }
  }
  return {
    title: c.title,
    start_time: `${c.date}T${c.startTime}:00`,
    end_time: c.endTime ? `${c.date}T${c.endTime}:00` : null,
    all_day: false,
    location: c.location,
  }
}

/** Rows for the review. Everything is ticked except what is already on the calendar. */
export function itemsFromCandidates(candidates: readonly ImportCandidate[], existing: ReadonlySet<string>): ReviewItem[] {
  return candidates.map((c, i) => {
    const values = candidateToValues(c)
    const duplicate = existing.has(duplicateKey(values.title, values.start_time))
    return { id: `import-${i}`, values, checked: !duplicate, duplicate, warnings: c.warnings, source: c.source }
  })
}

export function toggleItem(items: readonly ReviewItem[], id: string): ReviewItem[] {
  return items.map((it) => (it.id === id ? { ...it, checked: !it.checked } : it))
}

export function setAllChecked(items: readonly ReviewItem[], checked: boolean): ReviewItem[] {
  return items.map((it) => ({ ...it, checked }))
}

/** Replaces an item's values (from the event form or an inline edit) and checks it against the calendar again. */
export function updateItemValues(
  items: readonly ReviewItem[],
  id: string,
  values: ReviewValues,
  existing: ReadonlySet<string>
): ReviewItem[] {
  return items.map((it) => {
    if (it.id !== id) return it
    const duplicate = existing.has(duplicateKey(values.title, values.start_time))
    // A row that just became a duplicate is unticked; one that stopped being one keeps the person's choice.
    return { ...it, values, duplicate, checked: duplicate && !it.duplicate ? false : it.checked }
  })
}

export const selectedItems = (items: readonly ReviewItem[]): ReviewItem[] => items.filter((it) => it.checked)

/** "Add 3 events", "Add 1 event", or "Add events" when nothing is ticked. */
export function addLabel(count: number): string {
  if (count <= 0) return 'Add events'
  return count === 1 ? 'Add 1 event' : `Add ${count} events`
}

/** The parts the screen formats with the app's time setting. */
export function whenParts(values: ReviewValues): {
  date: string
  endDate: string | null
  start: string | null
  end: string | null
  allDay: boolean
} {
  const date = values.start_time.slice(0, 10)
  const endDay = values.end_time ? values.end_time.slice(0, 10) : null
  if (values.all_day) return { date, endDate: endDay && endDay !== date ? endDay : null, start: null, end: null, allDay: true }
  return {
    date,
    endDate: endDay && endDay !== date ? endDay : null,
    start: values.start_time.slice(11, 16),
    end: values.end_time ? values.end_time.slice(11, 16) : null,
    allDay: false,
  }
}
