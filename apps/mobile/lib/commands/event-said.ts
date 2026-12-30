/**
 * Which event is meant by an `event.add`: from free text or from separate values (docs/specs/smart-home.md 5.3). Pure, for
 * the command itself (./events.ts) and for the card that asks about it later (./held.ts).
 */
import { shiftWallClock } from '../recurrence'
import { isWallClock, parseWallClock, toWallClock } from '../wallclock'
import { readText } from './envelope'
import { SAY } from './sentences'
import { allDayEvent, HOUR_MINUTES, isDay, readSpokenEvent, type Unclear } from './spoken-event'
import type { EventDraft } from './types'

const MAX_TEXT_CHARS = 500
const MAX_TITLE_CHARS = 200

export type Wanted = { text: string } | { title: string; start: string; end: string | null; allDay: boolean }

const NO_ZONE = /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d)?)?$/
const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?(?:Z|[+-]\d\d:\d\d)$/
const isWhen = (v: unknown): v is string =>
  typeof v === 'string' && isDay(v.slice(0, 10)) && ((NO_ZONE.test(v) && (v.length === 10 || isWallClock(seconds(v)))) || (INSTANT.test(v) && !Number.isNaN(Date.parse(v))))
const seconds = (wall: string) => (wall.length === 16 ? `${wall}:00` : wall)

/** Checks the values, which come from another process. */
export function understandEvent(command: Record<string, unknown>): { ok: true; wanted: Wanted } | { ok: false; sentence: string } {
  const free = command.text != null
  const said = readText(free ? command.text : command.title, free ? MAX_TEXT_CHARS : MAX_TITLE_CHARS)
  if (!said.ok) return { ok: false, sentence: said.reason === 'long' ? SAY.tooLong : SAY.unreadable }
  // Without a letter or a number nothing was heard.
  const text = /[\p{L}\p{N}]/u.test(said.text) ? said.text.replace(/\s+/g, ' ').trim() : ''
  if (free) return text === '' ? { ok: false, sentence: SAY.nothingHeard } : { ok: true, wanted: { text } }
  const { start, end, allDay } = command
  if (!isWhen(start) || !(end == null || isWhen(end)) || !(allDay == null || typeof allDay === 'boolean')) return { ok: false, sentence: SAY.unreadable }
  return { ok: true, wanted: { title: text, start, end: end ?? null, allDay: allDay === true } }
}

/** The event that is meant, or what has to be asked. `endSaid` is false for the usual hour, which is not read out. */
export type Meant = { event: EventDraft; endSaid: boolean } | { unclear: Unclear | 'end'; title: string }

function fromValues({ title, start, end, allDay }: Extract<Wanted, { title: string }>, zone: string, { timeZone }: { timeZone: string }): Meant {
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

/** `said` is the clock of the household when it was said, and `timeZone` the one of the device. */
export function meant(wanted: Wanted, found: { zone: string; said: string; timeZone: string }): Meant {
  if (!('text' in wanted)) return fromValues(wanted, found.zone, found)
  const read = readSpokenEvent(wanted.text, { today: found.said.slice(0, 10), minute: Number(found.said.slice(11, 13)) * HOUR_MINUTES + Number(found.said.slice(14, 16)) })
  return read.ok ? { event: read.event, endSaid: read.endSaid } : { unclear: read.what, title: read.title }
}

/** A time that the clock skips in spring is the one that it shows instead, as the calendar draws it. */
export function real(event: EventDraft, zone: string): EventDraft {
  if (event.allDay) return event
  const shown = (wall: string) => toWallClock(parseWallClock(wall, zone), zone)
  const [start, end] = [shown(event.start), shown(event.end)]
  return { ...event, start, end: end > start ? end : shiftWallClock(start, HOUR_MINUTES * 60_000) }
}
