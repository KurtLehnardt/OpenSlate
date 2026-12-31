/**
 * "What is on today": what the Today screen shows, in a sentence. The events, the order, what is running and what is over
 * come from the same functions as the screen (lib/calendar-events.ts, lib/today). "Today" is the day of the household at
 * the moment when it was asked.
 */
import { addDaysTo, agendaRange, buildAgenda, type Agenda } from '../today/agenda'
import { calendarEvents } from '../calendar-events'
import type { CalendarEventData } from '../calendar-event'
import { wallClockRange } from '../calendar-layout'
import type { TimeFormatPreference } from '../dates'
import { createExternalProviders } from '../external-calendar/create-providers'
import { collectWithStatus, type CollectedEvents } from '../external-calendar/merge'
import { mealSlotTime } from '../meal-event-time'
import { usableZone } from '../taskDay'
import { loadTimeFormat } from '../time-format-store'
import { dinnerEvents, dinnerOf } from '../today/dinner'
import { showsToday, tileOn } from '../today/settings'
import { loadTodayDevice, loadTodayTiles } from '../today/store'
import { untilText, UNREAD_WORDS } from '../today/words'
import { toWallClock } from '../wallclock'
import type { Handler } from './handler'
import { cutText, joinSpoken, SPOKEN_NAMES } from './sentences'
import { spokenTime } from './spoken-time'

/** How long one source of events may take: a person is waiting. */
export const EVENTS_WAIT_MS = 5000
/**
 * The native side waits 10 seconds in all, and the start of the app counts too. So the calendars have to be read this long
 * after the question at the latest. Then the answer still comes, and says that some calendars could not be loaded.
 */
const READ_BY_MS = 8000
const SHORTEST_WAIT_MS = 1000
/** The part of the wait that the subscriptions may take to be worked out. */
const FEEDS_SHARE = 0.8

/** What is left for the calendars `since` ms after the question. A clock that was changed in between changes little. */
export const eventsWait = (since: number): number => Math.min(EVENTS_WAIT_MS, Math.max(SHORTEST_WAIT_MS, READ_BY_MS - Math.max(0, since)))

interface Asked {
  zone: string
  /** Epoch ms. */
  at: number
  range: { start: string; end: string }
}

function asked(createdAt: string, timezone: string): Asked {
  const at = Date.parse(createdAt)
  const zone = usableZone(new Date(at), timezone)
  return { zone, at, range: agendaRange(toWallClock(new Date(at), zone).slice(0, 10)) }
}

interface Found {
  agenda: Agenda<CalendarEventData>
  /** Events may be missing, because a calendar could not be read. */
  partial: boolean
  format: TimeFormatPreference
}

const NUMBERS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten']
/** With more than SPOKEN_NAMES events, all-day ones may not take the room of the next ones. */
const MAX_ALL_DAY = 2

/**
 * The number of what is still to come or running, then all-day events, then what is on now, then the next ones with their
 * times. Titles are said as they are written, because one can be a name.
 */
export function agendaSentence({ agenda, partial, format }: Found): string {
  const time = (value: string) => spokenTime(value, format)
  const name = (event: CalendarEventData) => cutText(event.title) || 'an event without a title'
  const starts = (event: CalendarEventData) => `${name(event)} at ${time(event.start_time.slice(11, 16))}`

  // The midnight that ends today is not "tomorrow" for anybody.
  const tonight = `${addDaysTo(agenda.today, 1)}T00:00:00`
  const until = (event: CalendarEventData) => (event.end_time === tonight && event.start_time < tonight ? 'until midnight' : untilText(event, agenda.today, time))

  const { card } = agenda
  const running = [...(card.kind === 'now' ? [card.event] : []), ...agenda.running]
  const next = [...(card.kind === 'next' ? [card.event] : []), ...agenda.later]
  const count = agenda.allDay.length + running.length + next.length
  const unread = partial ? `${UNREAD_WORDS.some}.` : null
  if (count === 0) {
    if (partial) return `I found nothing ${agenda.earlier > 0 ? 'more ' : ''}for today, but some calendars could not be loaded.`
    return agenda.earlier > 0 ? 'Nothing more today.' : 'Nothing is planned for today.'
  }

  const allDay = agenda.allDay.slice(0, count > SPOKEN_NAMES ? MAX_ALL_DAY : count).map(({ event }) => name(event))
  const now = running.slice(0, SPOKEN_NAMES - allDay.length)
  const [first, ...then] = next.slice(0, SPOKEN_NAMES - allDay.length - now.length)
  const unsaidAllDay = agenda.allDay.length - allDay.length
  const unsaidNow = running.length - now.length
  const unsaid = next.length - (first ? 1 + then.length : 0)
  return [
    `${NUMBERS[count] ?? count} ${agenda.earlier > 0 ? 'more ' : ''}${count === 1 ? 'thing' : 'things'} today.`,
    allDay.length > 0 && `All day: ${joinSpoken([...allDay, ...(unsaidAllDay > 0 ? [`${unsaidAllDay} more`] : [])])}.`,
    now.length > 0 && `On now: ${joinSpoken([...now.map((e) => `${name(e)} ${until(e)}`), ...(unsaidNow > 0 ? [`${unsaidNow} more`] : [])])}.`,
    first && `Next is ${starts(first)}${then.length > 0 ? `, then ${joinSpoken(then.map(starts))}` : ''}.`,
    unsaid > 0 && `${unsaid} more after that.`,
    unread,
  ]
    .filter(Boolean)
    .join(' ')
}

export const agendaRead: Handler<null, Found, CollectedEvents> = {
  action: 'family.read',
  adds: false,
  understand: () => ({ ok: true, wanted: null }),

  async before(repos, household, { db, createdAt, now }) {
    const { zone, at, range } = asked(createdAt, household.timezone)
    const wait = eventsWait(now - at)
    const { device, ics, meals } = createExternalProviders({ db: async () => db, repos: async () => repos }, { deviceMustAnswer: true, feedsBudgetMs: wait * FEEDS_SHARE })
    // No error is logged: it could quote a title. That something is missing is said.
    return collectWithStatus([device, ics, meals], wallClockRange(range, zone)!, undefined, wait)
  },

  async find(repos, household, _wanted, { db, createdAt, isPad }, external) {
    const { zone, at, range } = asked(createdAt, household.timezone)
    const { settings, timezone } = household
    const [rows, members] = [await repos.events.listRange(household.id, range.start, range.end), await repos.members.list(household.id)]
    const events = calendarEvents(rows, external.events, range, { timezone: zone, members, settings })
    // As on the Today screen: what the dinner tile shows is not in the agenda. A device without that screen has no tile, and
    // its calendar shows the dinner.
    const dinner = dinnerOf(settings)
    // Siri is on iPads and iPhones only.
    const tile = showsToday(await loadTodayDevice(db, { isPad, os: 'ios' })) && tileOn(await loadTodayTiles(db), 'dinner') && !dinner.hidden
    const isDinner = tile ? dinnerEvents({ name: dinner.name, time: mealSlotTime(settings, 'dinner'), timezone }) : () => false
    return { agenda: buildAgenda(events.filter((e) => !isDinner(e)), at, zone), partial: external.partial, format: await loadTimeFormat(db) }
  },

  decide: (_wanted, found) => ({ outcome: { kind: 'answer', sentence: agendaSentence(found) } }),
}
