/**
 * What Settings > Alexa shows (issue #554, docs/specs/smart-home.md, 10.4). Pure, no react-native import.
 *
 * Alexa cannot ask OpenSlate anything without a server between them. It can read a calendar that is linked in the Alexa
 * app, and add, move and delete events in it. When new events of OpenSlate go into the same calendar, both sides see them.
 * So the only thing to choose here is that calendar. It is the same choice as "New events go to" in Settings > Calendars.
 */
import type { DeviceCalendar } from '../external-calendar/device/calendars'
import { LOCAL_TARGET } from '../external-calendar/device/constants'
import type { DeviceCalendarSettings } from '../external-calendar/device/settings'

/** Kinds of account that are only on the device, or that nobody can write to. Alexa links Google, Apple and Microsoft. */
const NOT_LINKED = ['local', 'subscribed', 'birthdays']

/**
 * Whether this calendar may be one that the Alexa app can link. iOS does not name the company behind an account, so a
 * calendar of another provider passes too, and the page says which three work.
 */
export const alexaMayRead = (c: DeviceCalendar): boolean => c.allowsModifications && !NOT_LINKED.includes(c.sourceType.toLowerCase())

export interface AlexaCalendars {
  options: DeviceCalendar[]
  /** Where new events go now: one of the options, OpenSlate (LOCAL_TARGET), or null for a calendar that Alexa cannot read. */
  current: string | null
}

/** `settings` as they apply on this device (resolveDeviceSettings). */
export function alexaCalendars(calendars: readonly DeviceCalendar[], settings: DeviceCalendarSettings): AlexaCalendars {
  const options = calendars.filter(alexaMayRead)
  const known = settings.target === LOCAL_TARGET || options.some((c) => c.id === settings.target)
  return { options, current: known ? settings.target : null }
}

/**
 * The change for one choice. A calendar has to be shown before new events can go to it, so both happen at once. OpenSlate
 * turns it off again and leaves the calendar on the screen: its events are still the family's.
 */
export const chooseCalendar = (id: string) => (current: DeviceCalendarSettings): Partial<DeviceCalendarSettings> =>
  id === LOCAL_TARGET || current.selected.includes(id) ? { target: id } : { selected: [...current.selected, id], target: id }

/** After the examples on Amazon's help page (docs/specs/smart-home.md, source 51). Alexa answers, not OpenSlate. */
export const ALEXA_PHRASES = [
  { title: 'Hear the calendar', phrase: "Alexa, what's on my calendar today?" },
  { title: 'Add an event', phrase: 'Alexa, add dentist to my calendar for Friday at three' },
  { title: 'Change an event', phrase: "Alexa, move dentist to four o'clock" },
  { title: 'Delete an event', phrase: "Alexa, delete my four o'clock event" },
] as const
