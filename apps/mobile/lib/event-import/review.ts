/**
 * The state behind the review screen: the candidates as editable rows, which are
 * ticked, which are already on the calendar. Pure; the screen holds the array
 * and calls these to make the next one.
 */
import { shiftWallClock, wallClockDiffMs } from '../recurrence'
import { addDays } from './dates'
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
  /** Starts that a repeating event leaves out, from a calendar file. The event form does not know them. */
  exdates?: string[]
  reminder_minutes?: number | null
}

/** The days that a repeating event leaves out, after the event form saved it: they move with its start. */
export function keptExdates(before: ReviewValues, after: ReviewValues): string[] | undefined {
  if (!before.exdates?.length || !after.recurrence_rule) return undefined
  const moved = wallClockDiffMs(after.start_time, before.start_time)
  return before.exdates.map((start) => shiftWallClock(start, moved))
}

export interface ReviewItem {
  id: string
  values: ReviewValues
  checked: boolean
  /** The same title and start are already on the calendar. */
  duplicate: boolean
  /** The person ticked or unticked this row themselves; it then no longer follows the duplicate check. */
  userChecked: boolean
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

/** How long an event with a start and no end lasts, as the event form and a device event default to. */
export const DEFAULT_DURATION_MINUTES = 60

/** The wall-clock values for a candidate: an all-day event runs the whole day, or days. A timed one with no end lasts an hour. */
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
  const start = `${c.date}T${c.startTime}:00`
  return {
    title: c.title,
    start_time: start,
    end_time: c.endTime ? `${c.date}T${c.endTime}:00` : shiftWallClock(start, DEFAULT_DURATION_MINUTES * 60_000),
    all_day: false,
    location: c.location,
  }
}

export const hasTitle = (values: ReviewValues): boolean => values.title.trim() !== ''

/** Rows for the review. Everything is ticked except what is already on the calendar. */
export function itemsFromCandidates(candidates: readonly ImportCandidate[], existing: ReadonlySet<string>): ReviewItem[] {
  return candidates.map((c, i) => {
    const values = candidateToValues(c)
    const duplicate = existing.has(duplicateKey(values.title, values.start_time))
    return { id: `import-${i}`, values, checked: !duplicate, userChecked: false, duplicate, warnings: c.warnings, source: c.source }
  })
}

/** Ticks or unticks one row. A row with no title cannot be ticked. */
export function toggleItem(items: readonly ReviewItem[], id: string): ReviewItem[] {
  return items.map((it) => (it.id === id ? { ...it, checked: hasTitle(it.values) ? !it.checked : false, userChecked: true } : it))
}

export function setAllChecked(items: readonly ReviewItem[], checked: boolean): ReviewItem[] {
  return items.map((it) => ({ ...it, checked: checked && hasTitle(it.values), userChecked: true }))
}

/** What a row's tick is when the person has not chosen: ticked unless it is on the calendar already. */
const followDuplicate = (it: ReviewItem, duplicate: boolean, values: ReviewValues): boolean => {
  if (!hasTitle(values)) return false
  return it.userChecked ? it.checked : !duplicate
}

/**
 * Replaces an item's values (from the event form or an inline edit) and checks it against the calendar again.
 * Typing never flips a row the person ticked or unticked; a row with no title is unticked.
 */
export function updateItemValues(
  items: readonly ReviewItem[],
  id: string,
  values: ReviewValues,
  existing: ReadonlySet<string>
): ReviewItem[] {
  return items.map((it) => {
    if (it.id !== id) return it
    const duplicate = existing.has(duplicateKey(values.title, values.start_time))
    return { ...it, values, duplicate, checked: followDuplicate(it, duplicate, values) }
  })
}

/** Checks every row against a new set of existing events (the calendar to add to changed, or the check finished). */
export function applyExisting(items: readonly ReviewItem[], existing: ReadonlySet<string>): ReviewItem[] {
  return items.map((it) => {
    const duplicate = existing.has(duplicateKey(it.values.title, it.values.start_time))
    return { ...it, duplicate, checked: followDuplicate(it, duplicate, it.values) }
  })
}

export const selectedItems = (items: readonly ReviewItem[]): ReviewItem[] => items.filter((it) => it.checked && hasTitle(it.values))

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

/** Today's calendar date in the device's own zone, as YYYY-MM-DD. */
export function deviceToday(): string {
  const n = new Date()
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`
}

/** True when `iso` is today or within the next 12 months of `today`. */
export function withinNextYear(iso: string, today: string): boolean {
  return iso >= today && iso < addDays(today, 365)
}

/**
 * A day such as "Tue, Mar 3", or "Tue, Jan 5, 2027" when it is not within the next 12 months (so a date that has passed,
 * or one a year or more away, always shows its year). The day is a calendar date, so it is read in the device's own zone.
 */
export function dayLabel(iso: string, today: string = deviceToday()): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', ...(withinNextYear(iso, today) ? {} : { year: 'numeric' as const }),
  })
}

/**
 * The days the duplicate check reads, plus the day an edited event now starts on. Without it an event moved to a day the
 * check never looked at would never be compared with what is already on the calendar there.
 */
export function daysWithEdited(days: readonly string[], values: Pick<ReviewValues, 'start_time'>): string[] {
  const day = values.start_time.slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && !days.includes(day) ? [...days, day].sort() : [...days]
}

/** Whether Add is enabled: something is ticked and nothing is running, the duplicate check is done and Settings' reminder is known. */
export function canAdd(state: { selected: number; busy: boolean; checking: boolean; reminderPending: boolean }): boolean {
  return state.selected > 0 && !state.busy && !state.checking && !state.reminderPending
}
