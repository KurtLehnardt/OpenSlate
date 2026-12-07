/**
 * Reward picture files (issue #72): <documents>/reward-images/<name>.
 *
 * The folder is resolved here at call time; only the file name is stored in
 * the database (lib/reward-image). Nothing here throws except
 * storeRewardImage, which reports a user-facing problem.
 *
 * Not in backups: a restore that points at a missing file shows the fallback
 * icon. Erase all data deletes the whole folder.
 */
import { Directory, File, Paths } from 'expo-file-system'
import {
  IMAGE_TOO_LARGE_MESSAGE,
  REWARD_IMAGE_DIR,
  isSafeRewardImageName,
  isWithinImageSizeCap,
  rewardImageFileNameOf,
} from './reward-image'

const imagesDir = () => new Directory(Paths.document, REWARD_IMAGE_DIR)

/** The stored file for `name`, or null when the name is not a safe bare name. */
function fileFor(name: string): File | null {
  return isSafeRewardImageName(name) ? new File(imagesDir(), name) : null
}

/** Local uri for a stored name, or null when the name is bad or the file is gone. */
export function rewardImageUri(name: string): string | null {
  try {
    const f = fileFor(name)
    return f && f.exists ? f.uri : null
  } catch {
    return null
  }
}

/**
 * Copy a picked file (already checked with checkPickedImage) to
 * reward-images/<name>. Rechecks the size of the copy; a copy over the cap is
 * deleted and reported. Returns the stored name.
 */
export function storeRewardImage(sourceUri: string, name: string): string {
  const dest = fileFor(name)
  if (!dest) throw new Error('Invalid picture name.')
  const dir = imagesDir()
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true })
  new File(sourceUri).copy(dest)
  if (!isWithinImageSizeCap(dest.size)) {
    deleteRewardImageFile(name)
    throw new Error(IMAGE_TOO_LARGE_MESSAGE)
  }
  return name
}

/** Delete one stored picture by name; never throws. True when it is gone. */
export function deleteRewardImageFile(name: string): boolean {
  try {
    const f = fileFor(name)
    if (!f) return false
    if (f.exists) f.delete()
    return !f.exists
  } catch {
    return false
  }
}

/** Delete the file a stored image_url value points at (no-op for icons, urls, none). */
export function deleteRewardImageValue(value: string | null | undefined): void {
  const name = rewardImageFileNameOf(value)
  if (name) deleteRewardImageFile(name)
}

/** Delete the whole reward-images folder (Erase all data). Throws if it exists and cannot be deleted. */
export function deleteRewardImagesFolder(): void {
  const dir = imagesDir()
  if (dir.exists) dir.delete()
}
