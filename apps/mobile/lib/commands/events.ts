/**
 * "Add an event": from free text or from separate values (docs/specs/smart-home.md 5.3).
 *
 * WHICH DAY. Words such as "tomorrow" count from the day of the household at the moment when they were said. A command that
 * waited in the queue keeps the day that was meant.
 *
 * WHAT IS WRITTEN is what the event form saves when a person types the same and changes nothing else: an hour when no end
 * was said, nobody in particular, the reminder of the settings, and the calendar that is chosen for new events on this
 * device. When that is a calendar of iOS, EventKit writes it, outside of our transaction (section 4.4).
 */
import type { TimeFormatPreference } from '../dates'
import type { Repos } from '../db/repos/types'
import { createEvent, eventFieldsFromForm } from '../event-series'
import { loadDeviceCalendars } from '../external-calendar/device/calendars'
import { LOCAL_TARGET } from '../external-calendar/device/constants'
import { getCalendarAccess } from '../external-calendar/device/permission'
import { loadDeviceSettings, resolveDeviceSettings } from '../external-calendar/device/settings'
import { defaultTargetId } from '../external-calendar/device/targets'
import { createDeviceEvent } from '../external-calendar/device/write'
import { shiftWallClock } from '../recurrence'
import { usableZone } from '../taskDay'
import { loadTimeFormat } from '../time-format-store'
import { spokenZone } from '../timezones'
import { isWallClock, parseWallClock, toWallClock } from '../wallclock'
import { readText } from './envelope'
import type { Handler, SaidAt } from './handler'
import { cutText, isCut, SAY } from './sentences'
import { allDayEvent, HOUR_MINUTES, isDay, readSpokenEvent, type Unclear } from './spoken-event'
import { spokenWhen } from './spoken-time'
import type { EventDraft } from './types'
import { within } from './within'

const MAX_TEXT_CHARS = 500
const MAX_TITLE_CHARS = 200
/** How long iOS may take to say which calendars there are. For the save see OUTSIDE_WAIT_MS in ./run.ts. */
export const CALENDAR_WAIT_MS = 2500
/** "At three", said a little after three, is not a time that has passed. */
const JUST_NOW_MS = 5 * 60_000

type Wanted = { text: string } | { title: string; start: string; end: string | null; allDay: boolean }

const NO_ZONE = /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d)?)?$/
const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?(?:Z|[+-]\d\d:\d\d)$/
const isWhen = (v: unknown): v is string =>
  typeof v === 'string' && isDay(v.slice(0, 10)) && ((NO_ZONE.test(v) && (v.length === 10 || isWallClock(seconds(v)))) || (INSTANT.test(v) && !Number.isNaN(Date.parse(v))))
const seconds = (wall: string) => (wall.length === 16 ? `${wall}:00` : wall)

/** Where the event goes, as the form would start. `unreachable`: a calendar of iOS is chosen, and iOS does not give it. */
interface Target {
  calendarId: string
  unreachable: boolean
}

interface Found {
  target: Target
  /** The household's zone. */
  zone: string
  /** The household's clock when it was said, and now. */
  said: string
  now: number
  timeZone: string
  reminder: number | null
  format: TimeFormatPreference
}

async function targetOf(repos: Repos, householdId: string, settings: Awaited<ReturnType<typeof loadDeviceSettings>>): Promise<Target> {
  const openSlate = { calendarId: LOCAL_TARGET, unreachable: false }
  if (settings.target === LOCAL_TARGET || !settings.selected.includes(settings.target)) return openSlate
  const members = await repos.members.list(householdId)
  const read = async () => ((await getCalendarAccess()) === 'granted' ? loadDeviceCalendars() : [])
  const calendars = await within(CALENDAR_WAIT_MS, read()).catch(() => [])
  if (calendars.length === 0) return { ...openSlate, unreachable: true }
  return { calendarId: defaultTargetId(calendars, resolveDeviceSettings(settings, calendars, members.map((m) => m.id))), unreachable: false }
}

/** The event that is meant, or what has to be asked. `endSaid` is false for the usual hour, which is not read out. */
type Meant = { event: EventDraft; endSaid: boolean } | { unclear: Unclear | 'end'; title: string }

function fromValues({ title, start, end, allDay }: Extract<Wanted, { title: string }>, zone: string, { timeZone }: SaidAt | Found): Meant {
  if (title === '') return { unclear: 'title', title }
  // An instant is a time on the household's clock. The day of an all-day event is the one that the device showed.
  const wall = (v: string, days: boolean) => (INSTANT.test(v) ? toWallClock(new Date(v), days ? timeZone : zone) : v.length === 10 ? `${v}T00:00:00` : seconds(v))
  if (allDay || start.length === 10) {
    const [first, last] = [wall(start, true).slice(0, 10), wall(end ?? start, true).slice(0, 10)]
    return last < first ? { unclear: 'end', title } : { event: allDayEvent(title, first, last), endSaid: true }
  }
  const from = wall(start, false)
  const to = end === null ? shiftWallClock(from, HOUR_MINUTES * 60_000) : wall(end, false)
  return to <= from ? { unclear: 'end', title } : { event: { title, start: from, end: to, allDay: false }, endSaid: end !== null }
}

function meant(wanted: Wanted, found: Found): Meant {
  if (!('text' in wanted)) return fromValues(wanted, found.zone, found)
  const read = readSpokenEvent(wanted.text, { today: found.said.slice(0, 10), minute: Number(found.said.slice(11, 13)) * HOUR_MINUTES + Number(found.said.slice(14, 16)) })
  return read.ok ? { event: read.event, endSaid: read.endSaid } : { unclear: read.what, title: read.title }
}

/** A time that the clock skips in spring is the one that it shows instead, as the calendar draws it. */
function real(event: EventDraft, zone: string): EventDraft {
  if (event.allDay) return event
  const shown = (wall: string) => toWallClock(parseWallClock(wall, zone), zone)
  const [start, end] = [shown(event.start), shown(event.end)]
  return { ...event, start, end: end > start ? end : shiftWallClock(start, HOUR_MINUTES * 60_000) }
}

const QUESTIONS: Record<Exclude<Unclear, 'repeats'>, (title: string) => string> = {
  title: () => "I didn't hear what the event is called. What is it?",
  day: (title) => (title ? `I didn't hear a day for ${title}. What day is it?` : 'What day is it?'),
  time: (title) => (title ? `I didn't hear a time for ${title}. What time is it?` : 'What time is it?'),
  again: () => "I'm not sure which day and time you mean. Please say the event again with one day and one time.",
}

/** What the event form hands over when it is saved (components/events/EventForm.tsx). */
const formValues = (event: EventDraft, reminder: number | null, own: boolean) => ({
  title: event.title,
  start_time: event.start,
  end_time: event.end,
  all_day: event.allDay,
  location: undefined,
  description: undefined,
  member_id: undefined,
  memberIds: [],
  color_override: undefined,
  recurrence_rule: undefined,
  reminder_minutes: reminder || undefined,
  countdown: own ? false : undefined,
})

export const eventAdd: Handler<Wanted, Found, Target> = {
  action: 'event.add',
  adds: true,

  understand(command) {
    const free = command.text != null
    const said = readText(free ? command.text : command.title, free ? MAX_TEXT_CHARS : MAX_TITLE_CHARS)
    if (!said.ok) return { ok: false, sentence: said.reason === 'long' ? SAY.tooLong : SAY.unreadable }
    const text = said.text.replace(/\s+/g, ' ').trim()
    if (free) return text === '' ? { ok: false, sentence: SAY.nothingHeard } : { ok: true, wanted: { text } }
    const { start, end, allDay } = command
    if (!isWhen(start) || !(end == null || isWhen(end)) || !(allDay == null || typeof allDay === 'boolean')) return { ok: false, sentence: SAY.unreadable }
    return { ok: true, wanted: { title: text, start, end: end ?? null, allDay: allDay === true } }
  },

  before: async (repos, household, { db }) => targetOf(repos, household.id, await loadDeviceSettings(db)),

  async find(repos, household, _wanted, { db, now, createdAt, timeZone }, target) {
    const zone = usableZone(new Date(now), household.timezone)
    const prefs = await repos.notificationPrefs.get()
    return {
      target,
      zone,
      said: toWallClock(new Date(createdAt), zone),
      now,
      timeZone,
      reminder: prefs.event_reminders ? prefs.event_reminder_minutes : null,
      format: await loadTimeFormat(db),
    }
  },

  decide(wanted, found) {
    const { target, zone, now, format } = found
    const what = meant(wanted, found)
    if ('unclear' in what) {
      if (what.unclear === 'repeats') return { outcome: { kind: 'failed', sentence: SAY.repeats } }
      if (what.unclear === 'end') return { outcome: { kind: 'failed', sentence: SAY.endFirst } }
      return { outcome: { kind: 'missing', sentence: QUESTIONS[what.unclear](cutText(what.title)), what: what.unclear } }
    }

    // Who hears only the beginning of a title cannot say yes to all of it.
    if (isCut(what.event.title)) return { outcome: { kind: 'missing', sentence: SAY.longTitle, what: 'text' in wanted ? 'again' : 'title' } }

    const event = real(what.event, zone)
    const today = toWallClock(new Date(now), zone).slice(0, 10)
    const over = event.allDay ? event.end.slice(0, 10) < today : parseWallClock(event.start, zone).getTime() < now - JUST_NOW_MS
    // The times are the household's. Somebody on a journey would take them for the ones of the device in their hand.
    const elsewhere = !event.allDay && [event.start, event.end].some((wall) => toWallClock(parseWallClock(wall, zone), found.timeZone) !== wall)
    const when = spokenWhen(event.start, what.endSaid ? event.end : null, event.allDay, today, format)
    const sentence = [
      `${cutText(event.title)}, ${when}${elsewhere ? `, ${spokenZone(zone, parseWallClock(event.start, zone))}` : ''}.`,
      over && 'That has already passed.',
      target.unreachable && 'It goes into OpenSlate, because your other calendar cannot be reached.',
      'Shall I add it?',
    ]
    const confirm = { sentence: sentence.filter(Boolean).join(' '), about: [event, target.calendarId], event }
    const values = formValues(event, found.reminder, target.calendarId === LOCAL_TARGET)
    if (target.calendarId !== LOCAL_TARGET) {
      return {
        confirm,
        async writeOutside() {
          await createDeviceEvent(target.calendarId, values, zone)
          return { kind: 'done', sentence: SAY.added }
        },
      }
    }
    return {
      confirm,
      async write({ repos, household }) {
        await createEvent(repos, household.id, eventFieldsFromForm(values))
        return { kind: 'done', sentence: SAY.added }
      },
    }
  },
}
