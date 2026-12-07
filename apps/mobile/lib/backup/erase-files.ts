import { deleteRewardImagesFolder } from '../reward-image-files'
import { sweepBackupCacheFiles } from './cache-files'

/**
 * Erase all data, files part: the cached backup copies and the whole
 * reward-images folder. Both are attempted even if one fails; the first
 * failure is rethrown so the erase result reports the sweep as incomplete.
 */
export function eraseLocalFiles(): void {
  let failure: unknown = null
  for (const sweep of [sweepBackupCacheFiles, deleteRewardImagesFolder]) {
    try {
      sweep()
    } catch (err) {
      failure ??= err
    }
  }
  if (failure) throw failure
}
