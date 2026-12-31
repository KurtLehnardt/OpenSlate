import { deleteMediaFolder } from '../media-files'
import { deleteRecipeImagesFolder } from '../recipe-image-files'
import { deleteRewardImagesFolder } from '../reward-image-files'
import { deleteWidgetFile } from '../../modules/openslate-widgets'
import { deleteInviteQrCodes, sweepBackupCacheFiles } from './cache-files'

/**
 * Erase all data, files part: the cached backup copies, the household
 * sharing invitation QR code (phase 4), the whole
 * reward-images and recipe-images folders, the whole photos folder (with
 * the photos trash, which also holds trashed recipe pictures) and the file that
 * the Home Screen widgets read. Each is attempted even if
 * another fails; the first failure is rethrown so the erase result reports
 * the sweep as incomplete.
 */
export function eraseLocalFiles(): void {
  let failure: unknown = null
  for (const sweep of [sweepBackupCacheFiles, deleteInviteQrCodes, deleteRewardImagesFolder, deleteRecipeImagesFolder, deleteMediaFolder, deleteWidgetFile]) {
    try {
      sweep()
    } catch (err) {
      failure ??= err
    }
  }
  if (failure) throw failure
}
