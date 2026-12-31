import { deleteMediaFolder } from '../media-files'
import { deleteRecipeImagesFolder } from '../recipe-image-files'
import { deleteRewardImagesFolder } from '../reward-image-files'
import { deleteInviteQrCodes, sweepBackupCacheFiles } from './cache-files'

/**
 * Erase all data, files part: the cached backup copies, the household
 * sharing invitation QR code (phase 4), the whole
 * reward-images and recipe-images folders, and the whole photos folder (with
 * the photos trash, which also holds trashed recipe pictures). The file of the
 * Home Screen widgets is apart (lib/widgets/run.ts). Each is attempted even if
 * another fails; the first failure is rethrown so the erase result reports
 * the sweep as incomplete.
 */
export function eraseLocalFiles(): void {
  let failure: unknown = null
  for (const sweep of [sweepBackupCacheFiles, deleteInviteQrCodes, deleteRewardImagesFolder, deleteRecipeImagesFolder, deleteMediaFolder]) {
    try {
      sweep()
    } catch (err) {
      failure ??= err
    }
  }
  if (failure) throw failure
}
