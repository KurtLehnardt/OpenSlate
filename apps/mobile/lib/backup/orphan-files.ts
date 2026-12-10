import type { Driver } from '../db/driver'
import { KV_KEYS } from '../db/kv-keys'
import {
  deleteUnreferencedMediaFiles,
  purgeMediaTrash,
  recoverMediaFromTrash,
  sweepOrphanMediaFiles,
} from '../media-files'
import { sweepOrphanRewardImages } from '../reward-image-files'
import { sweepBackupCacheFiles } from './cache-files'

export interface OrphanSweepResult {
  /** Reward pictures deleted. */
  rewardImages: number
  /** Photo files moved back from photos-trash. */
  photosRecovered: number
  /** Photo files moved to photos-trash (or, finishing an erase, deleted). */
  photosRemoved: number
  /** photos-trash folders purged (older than MEDIA_TRASH_DAYS). */
  trashPurged: number
}

/**
 * Bring the stored files in line with the rows. Run after a restore (which
 * replaces rows without the release hooks) and once per launch (a crash
 * between copying a file and saving its row).
 *
 *   - Reward pictures no reward names are deleted (they can be picked again).
 *   - Photos are never deleted here: first every file a media row names is
 *     moved back from photos-trash (a newer backup restored after an older
 *     one), then every file no row names is moved to photos-trash, and trash
 *     older than 30 days is purged (lib/media-files).
 *   - Exception: while kv file_erase_pending is set (Erase all data could not
 *     delete its files), photos no row names, the trash and the cached backup
 *     copies are deleted outright, then the flag is cleared.
 *
 * Every step is attempted even if another fails; the first failure is
 * rethrown.
 */
export async function sweepOrphanFiles(d: Driver, opts: { now?: Date } = {}): Promise<OrphanSweepResult> {
  const now = opts.now ?? new Date()
  const result: OrphanSweepResult = { rewardImages: 0, photosRecovered: 0, photosRemoved: 0, trashPurged: 0 }
  let failure: unknown = null
  const attempt = async (step: () => Promise<void> | void) => {
    try {
      await step()
    } catch (err) {
      failure ??= err
    }
  }

  await attempt(async () => {
    result.rewardImages = await sweepOrphanRewardImages(d)
  })

  let erasePending = false
  await attempt(async () => {
    const row = await d.get<{ value: string | null }>('SELECT value FROM kv WHERE key = ?', [KV_KEYS.fileErasePending])
    erasePending = row?.value === '1'
  })

  if (erasePending) {
    let done = true
    const step = async (fn: () => Promise<void> | void) => {
      try {
        await fn()
      } catch (err) {
        done = false
        failure ??= err
      }
    }
    await step(async () => {
      result.photosRemoved = await deleteUnreferencedMediaFiles(d)
    })
    await step(() => void sweepBackupCacheFiles())
    if (done) await attempt(() => d.run('DELETE FROM kv WHERE key = ?', [KV_KEYS.fileErasePending]).then(() => undefined))
  } else {
    await attempt(async () => {
      result.photosRecovered = await recoverMediaFromTrash(d)
    })
    await attempt(async () => {
      result.photosRemoved = await sweepOrphanMediaFiles(d, { now })
    })
    await attempt(() => {
      result.trashPurged = purgeMediaTrash(now)
    })
  }

  if (failure) throw failure
  return result
}
