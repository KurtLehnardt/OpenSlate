/**
 * Reading what another process sent. The queue file or the native call may be broken, cut off, from another version of
 * the app or made by somebody else, so each field is checked and only the known ones are passed on. The values of the
 * command itself are checked by its handler, with `readText` for everything that was said.
 */
import { isValidTimeZone } from '../timezones'
import { COMMAND_KINDS, COMMAND_SOURCES, COMMAND_VERSION, type CommandKind, type Envelope } from './types'

/** Far more than the longest command needs. Longer text is not even parsed. */
export const MAX_ENVELOPE_CHARS = 16_000

/** The command as it came: the kind is known, its values are not checked yet. */
export type RawCommand = { kind: CommandKind } & Record<string, unknown>
export type ReadEnvelope = Omit<Required<Envelope>, 'command'> & { command: RawCommand }

/** `unknown`: a version or a kind that this version of the app does not have. */
export type EnvelopeResult = { ok: true; envelope: ReadEnvelope } | { ok: false; reason: 'malformed' | 'unknown' }

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/
const ZONE = /^[A-Za-z0-9_+/-]{1,64}$/

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const matches = (v: unknown, pattern: RegExp): v is string => typeof v === 'string' && v === v.trim() && pattern.test(v)
const oneOf = <T extends string>(v: unknown, all: readonly T[]): v is T => (all as readonly unknown[]).includes(v)
/** true, false, or null when the platform cannot tell. Anything else is undefined. */
const flag = (v: unknown): boolean | null | undefined => (v == null ? null : typeof v === 'boolean' ? v : undefined)

function parse(input: unknown): unknown {
  if (typeof input !== 'string') return input
  if (input.length > MAX_ENVELOPE_CHARS) return null
  try {
    return JSON.parse(input)
  } catch {
    // The error is dropped on purpose: its message quotes the text.
    return null
  }
}

export function readEnvelope(input: unknown): EnvelopeResult {
  const raw = parse(input)
  if (!isObject(raw)) return { ok: false, reason: 'malformed' }
  const { version, id, command, createdAt, timeZone, source } = raw
  // The version first: the fields of another one may look different.
  if (version !== COMMAND_VERSION) return { ok: false, reason: 'unknown' }
  const locked = flag(raw.locked)
  const voiceOnly = flag(raw.voiceOnly)
  if (
    !matches(id, UUID) ||
    !matches(createdAt, INSTANT) ||
    Number.isNaN(Date.parse(createdAt)) ||
    !matches(timeZone, ZONE) ||
    !isValidTimeZone(timeZone) ||
    !oneOf(source, COMMAND_SOURCES) ||
    locked === undefined ||
    voiceOnly === undefined ||
    !isObject(command)
  ) {
    return { ok: false, reason: 'malformed' }
  }
  if (!oneOf(command.kind, COMMAND_KINDS)) return { ok: false, reason: 'unknown' }
  return {
    ok: true,
    envelope: { version, id, command: command as RawCommand, createdAt, timeZone, source, locked, voiceOnly },
  }
}

/** Marks that only change the direction of writing. They are not heard, and they can make a line look like another one. */
const DIRECTION_MARKS = /[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g
/** Control characters except tab and line breaks, and halves of characters, which SQLite would store as something else. */
const UNREADABLE = /[^\P{Cc}\t\n\r]|\p{Cs}/u

/** Text that a person said or typed, or why it cannot be used. */
export function readText(value: unknown, maxChars: number): { ok: true; text: string } | { ok: false; reason: 'long' | 'bad' } {
  if (typeof value !== 'string') return { ok: false, reason: 'bad' }
  if (value.length > maxChars) return { ok: false, reason: 'long' }
  if (UNREADABLE.test(value)) return { ok: false, reason: 'bad' }
  return { ok: true, text: value.replace(DIRECTION_MARKS, '') }
}
