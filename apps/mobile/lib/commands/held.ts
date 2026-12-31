/** The words for the commands that a person has to see in the app: what to decide about, and what can never be done. */
import { DEFAULT_TIME_FORMAT, type TimeFormatPreference } from '../dates'
import { usableZone } from '../taskDay'
import { toWallClock } from '../wallclock'
import { readEnvelope } from './envelope'
import { meant, real, understandEvent } from './event-said'
import { countToHear, cutText, isCut, joinSpoken, SPOKEN_NAMES, spokenName } from './sentences'
import { splitItems } from '@skylite/shared'
import { spokenWhen } from './spoken-time'
import type { EventDraft } from './types'

/** A command that was held back, as the native queue lists it. Without `text` the file could not be read. */
export interface HeldFile {
  id: string
  place: 'ask' | 'aside'
  text?: string
}

export interface HeldCommand {
  id: string
  question: string
  /** When it was said, or null when that is not known. */
  when: string | null
  /** It can still be added. Otherwise it can only be taken off the screen. */
  canAdd: boolean
  /** The event that the question names. */
  event?: EventDraft
}

/** The household's time zone and how this device writes times. Without it, what the command says and the usual form. */
export interface HeldClock {
  zone: string
  format: TimeFormatPreference
}

/** What was said, whatever the command is: the words of an event, or its first text. */
function saidIn(command: Record<string, unknown>): string | null {
  const text = command.kind === 'event.add' ? (command.text ?? command.title) : Object.entries(command).find(([key, value]) => key !== 'kind' && typeof value === 'string' && value.trim() !== '')?.[1]
  return typeof text === 'string' ? cutText(text) || null : null
}

function parsed(text: string | undefined): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text ?? '')
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** "today", "yesterday" or "9 days ago", by the days of the calendar here. */
function daysAgo(createdAt: unknown, now: number): string | null {
  const then = typeof createdAt === 'string' ? new Date(createdAt) : null
  if (!then || Number.isNaN(then.getTime())) return null
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((midnight(new Date(now)) - midnight(then)) / 86_400_000)
  // A clock that was wrong: "in 3 days" would help nobody.
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`
}

/** An event with its day and its time. null when something was not said: then nothing can be added with a tap. */
function eventQuestion(command: Record<string, unknown>, said: { createdAt: string; timeZone: string }, clock: HeldClock | null, now: number): Asked | null {
  const zone = usableZone(new Date(now), clock?.zone ?? said.timeZone)
  const understood = understandEvent(command)
  if (!understood.ok) return null
  const what = meant(understood.wanted, { zone, timeZone: said.timeZone, said: toWallClock(new Date(said.createdAt), zone) })
  if ('unclear' in what || isCut(what.event.title)) return null
  const event = real(what.event, zone)
  const today = toWallClock(new Date(now), zone).slice(0, 10)
  return { question: `Add ${cutText(event.title)}, ${spokenWhen(event.start, what.endSaid ? event.end : null, event.allDay, today, clock?.format ?? DEFAULT_TIME_FORMAT)}?`, event }
}

interface Asked {
  question: string
  event?: EventDraft
}

function ask(file: HeldFile, raw: Record<string, unknown>, clock: HeldClock | null, now: number): Asked | null {
  const read = readEnvelope(file.text)
  if (file.place !== 'ask' || !read.ok) return null
  const { command } = read.envelope
  if (command.kind === 'event.add') return eventQuestion(command, read.envelope, clock, now)
  if (command.kind !== 'grocery.add' || typeof command.items !== 'string') return { question: `Add “${saidIn(raw) ?? '…'}”?` }
  const items = splitItems(command.items)
  const more = items.length - SPOKEN_NAMES
  const names = joinSpoken([...items.slice(0, SPOKEN_NAMES).map(spokenName), ...(more > 0 ? [`${more} more`] : [])])
  const count = countToHear(items, names)
  return { question: count ? `Add ${count}: ${names}?` : `Add ${names}?` }
}

/** A question is over when it was not answered, so these are only seen when a file was left behind. */
const NOT_ANSWERED: Record<string, string> = {
  'agenda.read': 'A question about today was not answered.',
  'dinner.read': 'A question about dinner was not answered.',
}

export function describeHeld(file: HeldFile, now: number, clock: HeldClock | null = null): HeldCommand {
  const envelope = parsed(file.text)
  const command = typeof envelope.command === 'object' && envelope.command !== null ? (envelope.command as Record<string, unknown>) : {}
  const notAnswered = NOT_ANSWERED[String(command.kind)]
  const asked = notAnswered ? null : ask(file, command, clock, now)
  const said = saidIn(command)
  const when = daysAgo(envelope.createdAt, now)
  return {
    id: file.id,
    question: asked?.question ?? notAnswered ?? (said ? `This could not be added: “${said}”` : 'Something you said could not be read.'),
    when: when && `You said this ${when}.`,
    canAdd: asked !== null,
    ...(asked?.event && { event: asked.event }),
  }
}

/** Said after the data was replaced, when the files of those commands could not be deleted. */
export const COMMANDS_LEFT = 'Something you told Siri before could not be deleted, so it may still be added.'

/** For the question before the data of the device is replaced or erased. Empty when nothing waits. */
export function waitingNote(count: number): string {
  if (count <= 0) return ''
  return count === 1
    ? 'One thing you told Siri has not been added yet. It is deleted too.'
    : `${count} things you told Siri have not been added yet. They are deleted too.`
}
