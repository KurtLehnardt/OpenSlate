/**
 * "Say calendar and meals out loud" (docs/specs/smart-home.md, section 6), for this device only: in kv, never synced and
 * not in BACKUP_KV_KEYS, as the shared display setting. It is asked only for a locked device. An unlocked one may say what
 * it may show. The groceries are not affected.
 */
import type { Driver } from '../db/driver'
import { KV_KEYS, kvGet, kvSet } from '../db/kv'

/** Only while this device is unlocked (the default), or also while it is locked, which includes a HomePod that uses it. */
export type OutLoud = 'unlocked' | 'locked'

/** Anything but the one word that allows more counts as the default. */
export const loadOutLoud = async (d: Driver): Promise<OutLoud> => ((await kvGet(d, KV_KEYS.commandsOutLoud)) === 'locked' ? 'locked' : 'unlocked')

export async function saveOutLoud(d: Driver, choice: OutLoud): Promise<void> {
  await kvSet(d, KV_KEYS.commandsOutLoud, choice === 'locked' ? 'locked' : 'unlocked')
}
