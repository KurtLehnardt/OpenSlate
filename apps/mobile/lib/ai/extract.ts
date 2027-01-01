/**
 * From what a model found in a document to suggestions that a parent can look at (#183). Pure: no network, no clock and
 * no database. The request itself goes through the guard: `document` for the text of a paste or a PDF, and
 * `readDocument` for a photo. Its answer, already read strictly by extract-schema.ts, comes here.
 *
 * The model is not told what day it is. It gives a day as it is written, often without a year, and the real day is found
 * here with the rules of the event import (lib/event-import/dates.ts): the next time from `today` on, which is the
 * date in the household's time zone. A written weekday has to agree. What cannot be placed is left out, with the reason.
 */
import { addDays, resolveDate, type DateMatch, type ResolvedDate } from '../event-import/dates'
import { assertWallClock } from '../wallclock'
import { WEEKDAYS, type DocumentItem, type DocumentItems } from './types'

export type Suggestion =
  | {
      type: 'event'
      title: string
      /** Wall-clock 'YYYY-MM-DDTHH:mm:ss' in the household's zone. */
      start: string
      /** Null when no end is written. An all-day event always has one. */
      end: string | null
      allDay: boolean
      place: string | null
      /** Things to look at, such as an assumed year. */
      warnings: string[]
    }
  | { type: 'task'; title: string; /** YYYY-MM-DD, or null. */ due: string | null; warnings: string[] }
  | { type: 'list_item'; title: string }

export interface Extraction {
  suggestions: Suggestion[]
  /** Things that were found but have no day that can be used. The title is the document's. */
  unplaced: Array<{ title: string; reason: string }>
  /** How many more were left out, because they were not valid or too many. */
  dropped: number
}

interface WrittenDay {
  year: number | null
  month: number
  day: number
}
function written(date: string): WrittenDay {
  const [day, month, year] = date.split('-').map(Number).reverse()
  return { year: year ?? null, month, day }
}

function dayOf({ date, weekday, endDate }: DocumentItem, today: string): ResolvedDate {
  const start = date === null ? null : written(date)
  if (!start && weekday === null) return { ok: false, reason: 'no date' }
  const end = start && endDate !== null && endDate !== date ? written(endDate) : null
  const match: DateMatch = {
    index: 0,
    length: 0,
    // Monday is first in WEEKDAYS, and Sunday is 0 for a DateMatch.
    weekday: weekday === null ? null : (WEEKDAYS.indexOf(weekday) + 1) % 7,
    weekdayOnly: start === null,
    month: start?.month ?? null,
    day: start?.day ?? null,
    year: start?.year ?? null,
    endMonth: end?.month ?? null,
    endDay: end?.day ?? null,
    endYear: end?.year ?? null,
    isRange: end !== null,
  }
  return resolveDate(match, today, { yearHint: null, schoolYear: null })
}

function eventOf(item: DocumentItem, { start: day, end: lastDay, warnings }: Extract<ResolvedDate, { ok: true }>): Suggestion {
  const event = { type: 'event' as const, title: item.title, place: item.place }
  if (item.startTime === null) {
    const more = item.endTime === null ? [] : ['Only an end time was written']
    return { ...event, start: `${day}T00:00:00`, end: `${lastDay ?? day}T23:59:59`, allDay: true, warnings: [...warnings, ...more] }
  }
  const start = `${day}T${item.startTime}:00`
  // The same time twice says nothing about the end.
  if (item.endTime === null || (lastDay === null && item.endTime === item.startTime)) return { ...event, start, end: lastDay === null ? null : `${lastDay}T23:59:00`, allDay: false, warnings }
  // A party from 19:00 to 00:30 ends the next day.
  const overnight = lastDay === null && item.endTime < item.startTime
  const end = `${overnight ? addDays(day, 1) : (lastDay ?? day)}T${item.endTime}:00`
  return { ...event, start, end, allDay: false, warnings: overnight ? [...warnings, 'Ends the next day'] : warnings }
}

/** `today` is the date in the household's time zone (`householdTodayKey`). Every time in the result passes assertWallClock. */
export function suggestionsFrom({ items, dropped }: DocumentItems, today: string): Extraction {
  const result: Extraction = { suggestions: [], unplaced: [], dropped }
  const seen = new Set<string>()
  const add = (suggestion: Suggestion) => {
    const key = JSON.stringify({ ...suggestion, title: suggestion.title.toLowerCase(), warnings: null })
    if (seen.has(key)) return
    seen.add(key)
    result.suggestions.push(suggestion)
  }
  for (const item of items) {
    const { title } = item
    if (item.type === 'list_item') {
      add({ type: 'list_item', title })
      continue
    }
    const day = dayOf(item, today)
    // A chore needs no day, but a written one that is wrong is not passed over.
    if (!day.ok && (item.type === 'event' || item.date !== null)) {
      result.unplaced.push({ title, reason: day.reason })
      continue
    }
    if (item.type === 'task' || !day.ok) {
      // Of several days the last one counts: it has to be done by then.
      add({ type: 'task', title, due: day.ok ? (day.end ?? day.start) : null, warnings: day.ok ? day.warnings : [] })
      continue
    }
    const event = eventOf(item, day)
    if (event.type === 'event') {
      assertWallClock(event.start, 'start of a suggestion')
      if (event.end !== null) assertWallClock(event.end, 'end of a suggestion')
    }
    add(event)
  }
  return result
}
