/**
 * The note of the commands that were applied, in kv under `commands.applied` (docs/specs/smart-home.md 4.2, 4.4).
 *
 * It is written in the transaction of the command itself, so there is never a write without its note or a note without
 * its write. A command that arrives again, because the app ended before its file in the queue was deleted, is found here
 * and not applied a second time, even when somebody has deleted the item since.
 *
 * It holds ids and nothing that was said. It is not in a backup, it is not synced, and Erase all data removes it.
 */
import type { Driver } from '../db/driver'
import { KV_KEYS, kvGet, kvSet, kvSetQuietly } from '../db/kv'

/** An older command is not applied silently: a person is asked (section 4.4). */
export const QUEUE_DAYS = 7
/**
 * The newest ids that are kept, far more than a household says in the days of the queue. There is no limit of time, because
 * a clock that is wrong for a moment must not make the app forget a command.
 */
export const MAX_NOTES = 1000

/** Swift writes a UUID in capitals. */
const keyOf = (id: string): string => id.toLowerCase()

type NoteKey = typeof KV_KEYS.commandsApplied | typeof KV_KEYS.commandsStarted

async function read(d: Driver, key: NoteKey): Promise<string[]> {
  try {
    const value: unknown = JSON.parse((await kvGet(d, key)) ?? '[]')
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
  } catch (err) {
    // A value that is broken must not stop every command from now on. An error of the database is not that.
    if (err instanceof SyntaxError) return []
    throw err
  }
}

const has = async (d: Driver, key: NoteKey, id: string): Promise<boolean> => (await read(d, key)).includes(keyOf(id))
const withId = async (d: Driver, key: NoteKey, id: string): Promise<string> => JSON.stringify([...(await read(d, key)), keyOf(id)].slice(-MAX_NOTES))

export const wasApplied = (d: Driver, id: string): Promise<boolean> => has(d, KV_KEYS.commandsApplied, id)

/** Pass the driver of the transaction that writes. The open screens are not told, because none of them shows the note. */
export async function noteApplied(d: Driver, id: string): Promise<void> {
  await kvSetQuietly(d, KV_KEYS.commandsApplied, await withId(d, KV_KEYS.commandsApplied, id))
}

/**
 * The same for what was written outside of our database, into a calendar of iOS. Here the open screens are told: the
 * settings are among what the calendars of iOS are read again for (hooks/useLocalInvalidation.ts), and nothing else tells
 * them of the new event.
 */
export async function noteAppliedOutside(d: Driver, id: string): Promise<void> {
  await kvSet(d, KV_KEYS.commandsApplied, await withId(d, KV_KEYS.commandsApplied, id))
}

/**
 * The commands that write outside of our database are marked as started before the write (section 4.4). One that is started
 * and not applied may have been done, so it is never done again by itself.
 */
export const wasStarted = (d: Driver, id: string): Promise<boolean> => has(d, KV_KEYS.commandsStarted, id)

export async function noteStarted(d: Driver, id: string): Promise<void> {
  await kvSetQuietly(d, KV_KEYS.commandsStarted, await withId(d, KV_KEYS.commandsStarted, id))
}

export const isTooOld = (createdAt: string, now: number): boolean => now - Date.parse(createdAt) > QUEUE_DAYS * 86_400_000
