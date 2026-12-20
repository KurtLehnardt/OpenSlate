/**
 * Finding which events are already on the calendar, so the review can untick
 * them. Pure: the readers (the OpenSlate database, EventKit) are passed in.
 * It only reads; nothing here can write.
 */
import { toWallClock } from '../wallclock'
import { addDays } from './dates'
import { existingKeys, type ExistingEvent } from './review'
import type { ImportCandidate } from './types'

/** The days that need a look: the start day of every candidate, once each. */
export function candidateDays(candidates: readonly Pick<ImportCandidate, 'date'>[]): string[] {
  return [...new Set(candidates.map((c) => c.date))].sort()
}

export interface ExistingReaders {
  /** OpenSlate's own events that start on [start, end), as wall-clock strings. */
  local(start: string, end: string): Promise<ExistingEvent[]>
  /** The chosen device calendar's events for that day, or absent when the target is OpenSlate. */
  device?(day: string, nextDay: string): Promise<ExistingEvent[]>
}

/** One query per day, so a schedule spread over a year does not read the whole year. A reader that fails is skipped. */
export async function loadExistingKeys(days: readonly string[], readers: ExistingReaders): Promise<Set<string>> {
  const found: ExistingEvent[] = []
  for (const day of days) {
    const next = addDays(day, 1)
    try {
      found.push(...(await readers.local(`${day}T00:00:00`, `${next}T00:00:00`)))
    } catch {
      // Without the check the row is simply ticked; nothing is lost.
    }
    if (readers.device) {
      try {
        found.push(...(await readers.device(day, next)))
      } catch {
        // No calendar access, or EventKit failed: the same.
      }
    }
  }
  return existingKeys(found)
}

/** A device event as the duplicate check sees it: the household's wall clock, or midnight for an all-day event. */
export function deviceEventToExisting(
  ev: { title?: string | null; startDate: Date | string; allDay?: boolean | null },
  tz: string
): ExistingEvent | null {
  const start = new Date(ev.startDate)
  if (Number.isNaN(start.getTime())) return null
  const title = ev.title ?? ''
  if (ev.allDay) {
    // An all-day device event starts at midnight of its own day on the device.
    const p = (n: number) => String(n).padStart(2, '0')
    return { title, start_time: `${start.getFullYear()}-${p(start.getMonth() + 1)}-${p(start.getDate())}T00:00:00` }
  }
  return { title, start_time: toWallClock(start, tz) }
}
