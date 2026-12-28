/**
 * Countdowns (#248): the days left to an event that is marked "Show countdown"
 * (events.countdown), as "today", "tomorrow", "in 12 days" or "on now". Pure
 * logic with no react-native import, unit-testable under plain node.
 *
 * - Whole days, from the household's today to the event's first day. Stored
 *   times are wall-clock strings in the household's zone and days are
 *   subtracted as calendar days, so daylight saving never adds or takes one.
 * - An event is "today" for the whole of its first day. One that goes on after
 *   that day is "on now" until it ends.
 * - What is still to come goes first, then what is on now, then what is
 *   finished today, so that with room for one the school holidays never hide
 *   Christmas, nor this morning's playdate tonight's concert.
 * - A series counts to its next occurrence, found with the calendar's own
 *   expansion (lib/recurrence.ts expandEventRows), so a deleted, moved or
 *   edited day counts exactly as the calendar shows it.
 */
import type { EventView } from './db/repos/types'
import { endOf as endInZone } from './past-events'
import { expandEventRows, seriesEndBound, type Occurrence } from './recurrence'
import { addDays, daysBetween } from './task-schedule'

/** The most countdowns shown at once. */
export const MAX_COUNTDOWNS = 3

export interface Countdown {
  /** The entry's id on the calendar (an occurrence id for a series): opens it on the event page. */
  id: string
  title: string
  /** Whole days to the first day; 0 today and while it is on. */
  days: number
  /** It began on an earlier day and has not ended. */
  onNow: boolean
  event: Occurrence<EventView>
}

export interface Countdowns {
  items: Countdown[]
  /** Wall-clock time later today at which one that has begun or begins today is over, so the answer changes before midnight; null when none is. */
  changesAt: string | null
}

export function countdownWords({ days, onNow }: Pick<Countdown, 'days' | 'onNow'>): string {
  if (onNow) return 'on now'
  if (days === 0) return 'today'
  return days === 1 ? 'tomorrow' : `in ${days} days`
}

/**
 * How many days ahead a series is searched, in turn. Most have an occurrence
 * within a month and a yearly one within the second step, so a daily series is
 * never expanded for a year. The last step covers the rarest repeat the form
 * makes (every 99 years).
 */
const SEARCH_DAYS = [31, 400, 100 * 366] as const

const dayOf = (wallClock: string) => wallClock.slice(0, 10)

/** For the calendar's band an event without an end is over once it has begun. */
const endAsWritten = (e: Occurrence<EventView>) => e.end_time ?? e.start_time

const byStart = (a: Occurrence<EventView>, b: Occurrence<EventView>) =>
  a.start_time < b.start_time ? -1 : a.start_time > b.start_time ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0

/**
 * A "this and following" edit makes a second series, and nothing in the
 * database joins the halves: `later` continues `earlier` when it has the same
 * title and people and starts after the other has ended for good.
 */
function continues(later: EventView, earlier: EventView): boolean {
  if (!later.recurrence_rule || !earlier.recurrence_rule || later.title !== earlier.title) return false
  if ([...later.memberIds].sort().join() !== [...earlier.memberIds].sort().join()) return false
  const end = seriesEndBound(earlier.recurrence_rule, earlier.start_time)
  return end !== null && end < later.start_time
}

/**
 * The next countdowns at `now` (wall clock, household zone), nearest first
 * among those still to come, from the rows of events.listCountdowns. Each event or series is there once.
 * `visible` is what the calendar shows (its member filter): a hidden entry is
 * passed over, for a series in favour of its next visible one. With
 * `upcomingIn`, the household's zone, a timed one that has ended is passed over
 * in the same way, and one without an end lasts an hour, as in the agenda
 * (lib/past-events.ts). That is the Today screen; the calendar's band still says
 * "today" of it.
 */
export function nextCountdowns(
  rows: readonly EventView[],
  opts: { now: string; visible?: (event: EventView) => boolean; limit?: number; upcomingIn?: string }
): Countdowns {
  const { now, visible = () => true, limit = MAX_COUNTDOWNS, upcomingIn } = opts
  const today = dayOf(now)
  const from = `${today}T00:00:00`
  const endOf = (e: Occurrence<EventView>) => (upcomingIn && !e.all_day && endInZone(e, upcomingIn)) || endAsWritten(e)
  const isOver = (e: Occurrence<EventView>) =>
    upcomingIn && !e.all_day ? endOf(e) <= now : dayOf(e.start_time) < today && !(e.end_time && e.end_time > now)
  const next = (group: readonly EventView[], days: number) =>
    expandEventRows(group, from, `${addDays(today, days)}T00:00:00`).find((e) => e.countdown && !isOver(e) && visible(e))

  const masters = rows.filter((r) => r.recurrence_rule && r.countdown)
  const edited = new Map<string, EventView[]>(masters.map((m) => [m.id, []]))
  const found: { entry: Occurrence<EventView>; row: EventView }[] = []
  for (const row of rows) {
    if (row.recurrence_rule) continue
    const ofSeries = row.recurrence_parent_id && row.original_start ? edited.get(row.recurrence_parent_id) : undefined
    if (ofSeries) ofSeries.push(row)
    else if (row.countdown) {
      const entry = next([row], SEARCH_DAYS[2])
      if (entry) found.push({ entry, row })
    }
  }
  for (const master of masters) {
    const days = edited.get(master.id)!
    // The occurrences have the series' own people, so a hidden series is not searched day by day: only its edited days can show.
    const group = visible(master) ? [master, ...days] : days
    for (const ahead of group.length > 0 ? SEARCH_DAYS : []) {
      const entry = next(group, ahead)
      if (!entry) continue
      found.push({ entry, row: master })
      break
    }
  }

  found.sort((a, b) => byStart(a.entry, b.entry))
  const shown: typeof found = []
  for (const f of found) if (!shown.some((s) => continues(f.row, s.row))) shown.push(f)

  // `continues` needs the order of the starts; what is shown first is what is still to come.
  const rank = ({ entry: e }: (typeof found)[number]) => (dayOf(e.start_time) < today ? 1 : !e.all_day && endOf(e) <= now ? 2 : 0)
  shown.sort((a, b) => rank(a) - rank(b) || byStart(a.entry, b.entry))

  let changesAt: string | null = null
  const items = shown.map(({ entry }): Countdown => {
    const onNow = dayOf(entry.start_time) < today
    const end = endOf(entry)
    if (dayOf(end) === today && end > now && (changesAt === null || end < changesAt)) changesAt = end
    return { id: entry.id, title: entry.title, days: onNow ? 0 : daysBetween(today, dayOf(entry.start_time)), onNow, event: entry }
  })
  return { items: items.slice(0, limit), changesAt }
}

/** Points one countdown needs at the standard text size. */
const SLOT_WIDTH = 300

/** How many countdowns fit side by side in `width` points: one on a phone, up to three on an iPad, fewer with larger text. */
export function countdownSlots(width: number, fontScale: number): number {
  return Math.min(MAX_COUNTDOWNS, Math.max(1, Math.floor(width / (SLOT_WIDTH * Math.max(1, fontScale)))))
}
