import { deleteMediaFolder } from '../media-files'
import { deleteRewardImagesFolder } from '../reward-image-files'
import { sweepBackupCacheFiles } from './cache-files'

/**
 * Erase all data, files part: the cached backup copies, the whole
 * reward-images folder and the whole photos folder. Each is attempted even if
 * another fails; the first failure is rethrown so the erase result reports
 * the sweep as incomplete.
 */
export function eraseLocalFiles(): void {
  let failure: unknown = null
  for (const sweep of [sweepBackupCacheFiles, deleteRewardImagesFolder, deleteMediaFolder]) {
    try {
      sweep()
    } catch (err) {
      failure ??= err
    }
  }
  if (failure) throw failure
}
