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
import { KV_KEYS } from '../db/kv-keys'
// These do not announce a change: no screen shows the note, and a change of kv makes the app read its settings again.
import { kvRead, kvWrite } from '../sync/state'

/** An older command is not applied silently: a person is asked (section 4.4). */
export const QUEUE_DAYS = 7
/**
 * The newest ids that are kept, far more than a household says in the days of the queue. There is no limit of time, because
 * a clock that is wrong for a moment must not make the app forget a command.
 */
export const MAX_NOTES = 1000

/** Swift writes a UUID in capitals. */
const keyOf = (id: string): string => id.toLowerCase()

async function read(d: Driver): Promise<string[]> {
  try {
    const value: unknown = JSON.parse((await kvRead(d, KV_KEYS.commandsApplied)) ?? '[]')
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
  } catch (err) {
    // A value that is broken must not stop every command from now on. An error of the database is not that.
    if (err instanceof SyntaxError) return []
    throw err
  }
}

export async function wasApplied(d: Driver, id: string): Promise<boolean> {
  return (await read(d)).includes(keyOf(id))
}

/** Pass the driver of the transaction that writes. */
export async function noteApplied(d: Driver, id: string): Promise<void> {
  await kvWrite(d, KV_KEYS.commandsApplied, JSON.stringify([...(await read(d)), keyOf(id)].slice(-MAX_NOTES)))
}

export const isTooOld = (createdAt: string, now: number): boolean => now - Date.parse(createdAt) > QUEUE_DAYS * 86_400_000
