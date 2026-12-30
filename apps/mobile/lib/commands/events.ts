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
import { usableZone } from '../taskDay'
import { loadTimeFormat } from '../time-format-store'
import { spokenZone } from '../timezones'
import { parseWallClock, toWallClock } from '../wallclock'
import { meant, real, understandEvent, type Wanted } from './event-said'
import type { Handler } from './handler'
import { cutText, isCut, SAY } from './sentences'
import type { Unclear } from './spoken-event'
import { spokenWhen } from './spoken-time'
import type { EventDraft } from './types'
import { within } from './within'

/** How long iOS may take to say which calendars there are. For the save see OUTSIDE_WAIT_MS in ./run.ts. */
export const CALENDAR_WAIT_MS = 2500
/** "At three", said a little after three, is not a time that has passed. */
const JUST_NOW_MS = 5 * 60_000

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

  understand: understandEvent,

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
      // Neither a name nor a day, or separate values without a name.
      const nothingHeard = what.title === '' && (what.unclear === 'day' || !('text' in wanted))
      return { outcome: { kind: 'missing', sentence: QUESTIONS[what.unclear](cutText(what.title)), what: what.unclear }, nothingHeard }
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
    const warns = over || elsewhere || target.unreachable
    const confirm = { sentence: sentence.filter(Boolean).join(' '), about: [event, target.calendarId], event, ...(warns && { warns: true as const }) }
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
