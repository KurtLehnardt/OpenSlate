/**
 * The note of the commands that were applied, in kv under `commands.applied` (docs/specs/smart-home.md 4.2, 4.4).
 *
 * It is written in the transaction of the command itself, so there is never a write without its note or a note without
 * its write. A command that arrives again, because the app ended before its file in the queue was deleted, is found here
 * and not applied a second time, even when somebody has deleted the item since.
 *
 * It holds ids and times, and nothing that was said. It is not in a backup, it is not synced, and Erase all data removes it.
 */
import type { Driver } from '../db/driver'
import { KV_KEYS, kvGet, kvSet } from '../db/kv'

const DAY_SECONDS = 86_400

/** An older command is not applied silently: a person is asked (section 4.4). */
export const QUEUE_DAYS = 7
/** An id is kept for much longer than the queue can bring its command back without a question. */
export const NOTE_DAYS = 30
/** More commands than a household gives in the days of the queue. Only the newest ids are kept beyond it. */
export const MAX_NOTES = 1000

/** The id in small letters, and when it was applied, in seconds. */
type Note = [id: string, at: number]

const isNote = (v: unknown): v is Note => Array.isArray(v) && typeof v[0] === 'string' && Number.isFinite(v[1])
/** Swift writes a UUID in capitals. */
const keyOf = (id: string): string => id.toLowerCase()

async function read(d: Driver): Promise<Note[]> {
  try {
    const value: unknown = JSON.parse((await kvGet(d, KV_KEYS.commandsApplied)) ?? '[]')
    return Array.isArray(value) ? value.filter(isNote) : []
  } catch (err) {
    // A value that is broken must not stop every command from now on. An error of the database is not that.
    if (err instanceof SyntaxError) return []
    throw err
  }
}

export async function wasApplied(d: Driver, id: string): Promise<boolean> {
  return (await read(d)).some(([known]) => known === keyOf(id))
}

/** Pass the driver of the transaction that writes. */
export async function noteApplied(d: Driver, id: string, now: number): Promise<void> {
  const at = Math.floor(now / 1000)
  const kept = (await read(d)).filter(([, then]) => at - then <= NOTE_DAYS * DAY_SECONDS)
  await kvSet(d, KV_KEYS.commandsApplied, JSON.stringify([...kept, [keyOf(id), at]].slice(-MAX_NOTES)))
}

export const isTooOld = (createdAt: string, now: number): boolean => now - Date.parse(createdAt) > QUEUE_DAYS * DAY_SECONDS * 1000
