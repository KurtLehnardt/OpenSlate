import { deleteMediaFolder } from '../media-files'
import { deleteRecipeImagesFolder } from '../recipe-image-files'
import { deleteRewardImagesFolder } from '../reward-image-files'
import { sweepBackupCacheFiles } from './cache-files'

/**
 * Erase all data, files part: the cached backup copies, the whole
 * reward-images and recipe-images folders and the whole photos folder (with
 * the photos trash, which also holds trashed recipe pictures). Each is attempted even if
 * another fails; the first failure is rethrown so the erase result reports
 * the sweep as incomplete.
 */
export function eraseLocalFiles(): void {
  let failure: unknown = null
  for (const sweep of [sweepBackupCacheFiles, deleteRewardImagesFolder, deleteRecipeImagesFolder, deleteMediaFolder]) {
    try {
      sweep()
    } catch (err) {
      failure ??= err
    }
  }
  if (failure) throw failure
}
