/** The words of the Today screen (docs/specs/today-screen.md 3.3, 3.4, 11). Pure; times come formatted (lib/dates.ts). */
import { dayKeyForms, formatTimeSpan } from '../dates'
import { joinNames } from '../member-assign'
import { addDaysTo, type AgendaCard, type AgendaEvent } from './agenda'

const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`

/** "Next, in 48 minutes", "Next, in 1 hour 15 minutes". `now` is the minute the clock shows. */
export function nextLabel(start: number, now: number): string {
  const minutes = Math.ceil((start - now) / 60_000)
  if (minutes <= 0) return 'Next, now'
  const [h, m] = [Math.floor(minutes / 60), minutes % 60]
  return `Next, in ${[h > 0 && count(h, 'hour'), m > 0 && count(m, 'minute')].filter(Boolean).join(' ')}`
}

/** "Tomorrow", then "Tuesday, May 18". */
export function dayHeading(key: string, today: string): string {
  return key === addDaysTo(today, 1) ? 'Tomorrow' : dayKeyForms(key)[0]
}

/** "day 2 of 4"; null for an event of one day. */
export function dayOfText(day: number, days: number): string | null {
  return days > 1 ? `day ${day} of ${days}` : null
}

/** What an event says about itself in the words below. */
export interface WordedEvent extends AgendaEvent {
  location?: string
  members?: { name: string } | null
  assignees?: readonly { name: string }[]
  sourceName?: string
}

/** 'HH:mm' as display text (useTimeFormat's formatHHmm). */
export type FormatHHmm = (value: string) => string
const hhmm = (wall: string) => wall.slice(11, 16)

/** The time of a row: when it starts, or "All day". */
export function rowTime(event: AgendaEvent, allDay: boolean, format: FormatHHmm): string {
  return allDay ? 'All day' : format(hhmm(event.start_time))
}

/** "until 3:30 PM", "until tomorrow, 1:00 AM", "until Sunday, May 16, 5:00 PM"; "since 3:00 PM" when no end is known. */
export function untilText(event: AgendaEvent, today: string, format: FormatHHmm): string {
  const end = event.end_time
  if (!end || end <= event.start_time) return `since ${format(hhmm(event.start_time))}`
  const day = end.slice(0, 10)
  const on = day === today ? '' : `${day === addDaysTo(today, 1) ? 'tomorrow' : dayKeyForms(day)[0]}, `
  return `until ${on}${format(hhmm(end))}`
}

/** "4:00 to 5:30 PM"; a day is named only for an event that goes on for longer than the night. */
export function spanText(event: AgendaEvent, format: FormatHHmm): string {
  const start = event.start_time
  const end = event.end_time
  const from = format(hhmm(start))
  if (!end || end <= start) return from
  const overnight = end.slice(0, 10) > start.slice(0, 10) && end.slice(11) >= start.slice(11)
  return overnight ? `${from} to ${dayKeyForms(end.slice(0, 10))[0]}, ${format(hhmm(end))}` : formatTimeSpan(from, format(hhmm(end)))
}

/** The line below the title of the large card: when (the label already says until when for a running event) and where. */
export function cardDetail(card: Extract<AgendaCard<WordedEvent>, { event: WordedEvent }>, format: FormatHHmm): string {
  return [card.kind === 'next' ? spanText(card.event, format) : null, card.event.location].filter(Boolean).join(', ')
}

/** "for Leo and Robin", or the name the calendar gives an event that is for nobody in particular. */
function people(event: WordedEvent): string | null {
  if (event.assignees?.length) return `for ${joinNames(event.assignees.map((m) => m.name))}`
  return event.members?.name && event.members.name !== event.sourceName ? event.members.name : null
}

/** The VoiceOver label of the large card, after its first words: "Soccer practice, 4:00 to 5:30 PM, North field, for Leo". */
export function cardSentence(card: Extract<AgendaCard<WordedEvent>, { event: WordedEvent }>, format: FormatHHmm): string {
  return [card.event.title, cardDetail(card, format), people(card.event), card.event.sourceName].filter(Boolean).join(', ')
}

/** The VoiceOver label of a row, in the order of the calendar's list (components/calendar/ScheduleView.tsx). */
export function rowSentence(event: WordedEvent, when: string): string {
  const who = event.members?.name && event.members.name !== event.sourceName ? event.members.name : null
  return [event.title, when, event.location && `at ${event.location}`, who, event.sourceName].filter(Boolean).join(', ')
}

/** The times of an event as a row's label says them. */
export function rowWhen(event: AgendaEvent, allDay: boolean, format: FormatHHmm): string {
  return allDay ? 'All day' : spanText(event, format)
}

/** In the place of the large card when nothing with a time is left. Never said while a calendar is unread. */
export function calmText(kind: 'over' | 'empty', hasAllDay: boolean): string {
  if (kind === 'over') return 'Nothing more today'
  return hasAllDay ? 'Nothing else today' : 'Nothing planned today'
}

/** What the screen says when something could not be read, and while it is read again. */
export const UNREAD_WORDS = {
  /** In place of the large card, or of everything. */
  all: 'Could not load the calendar',
  /** Below the events that could be read. */
  some: 'Some calendars could not be loaded',
  again: 'Loading the calendar',
}

export interface FooterCounts {
  /** Today's events that are not shown because there is no room. */
  now: number
  later: number
  /** Today's events that are over. */
  earlier: number
  /** Today has any event at all. */
  any: boolean
}

/** What the footer can say, the longest first; the screen takes the first that fits on its line. */
export function footerForms({ now, later, earlier, any }: FooterCounts, narrow: boolean): string[] {
  const more = [now && `${now} more now`, later && (now ? `${later} later` : `${later} more later`), earlier && `${earlier} earlier`].filter(Boolean).join(', ')
  if (!more) return [any ? 'See the whole day' : 'See the calendar']
  return narrow ? [`${more}: whole day`, more] : [`${more}: see the whole day`, `${more}: whole day`, more]
}

