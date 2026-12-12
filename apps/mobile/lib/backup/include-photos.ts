/**
 * Settings > Backup > Include photos (issue #207): off by default. Stored per
 * device in kv backup.includePhotos ('1' = on); never part of a backup.
 */
import type { Driver } from '../db/driver'
import { KV_KEYS, kvGet, kvRemove, kvSet } from '../db/kv'

/** True only when the switch was turned on; a missing or unreadable value is off. */
export async function getIncludePhotos(d: Driver): Promise<boolean> {
  try {
    return (await kvGet(d, KV_KEYS.backupIncludePhotos)) === '1'
  } catch {
    return false
  }
}

export async function setIncludePhotos(d: Driver, on: boolean): Promise<void> {
  if (on) await kvSet(d, KV_KEYS.backupIncludePhotos, '1')
  else await kvRemove(d, KV_KEYS.backupIncludePhotos)
}

/** The hint under the switch. */
export const INCLUDE_PHOTOS_HINT =
  'Adds photo, video, recipe picture and reward picture files to the backup, which makes the file much larger. A backup with ' +
  'photos holds your private family pictures, so store it carefully.'
