/**
 * Reward picture files (issue #72): <documents>/reward-images/<name>.
 *
 * The folder is resolved here at call time; only the file name is stored in
 * the database (lib/reward-image). Nothing here throws except
 * storeRewardImage, which reports a user-facing problem.
 *
 * Not in plain backups; a backup with Include photos on carries the files
 * (lib/backup/archive.ts). A restore that points at a missing file shows the
 * fallback icon. Erase all data deletes the whole folder.
 */
import { STORED_IMAGE_TOO_BIG_MESSAGE } from './media-limits'
import { Directory, File, Paths } from 'expo-file-system'
import type { Driver } from './db/driver'
import {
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
    throw new Error(STORED_IMAGE_TOO_BIG_MESSAGE)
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

/**
 * Delete every file in reward-images/ that no reward names (after a restore,
 * which replaces rewards without the release hook, and once at launch to
 * catch a crash between copy and save). Resolves how many files were deleted.
 * If the rewards cannot be read nothing is deleted; throws only then or when
 * the folder cannot be listed.
 */
export async function sweepOrphanRewardImages(d: Driver): Promise<number> {
  const dir = imagesDir()
  if (!dir.exists) return 0
  const rows = await d.all<{ image_url: string | null }>('SELECT image_url FROM rewards')
  const keep = new Set<string>()
  for (const r of rows) {
    const name = rewardImageFileNameOf(r.image_url)
    if (name) keep.add(name)
  }
  let n = 0
  for (const entry of dir.list()) {
    if (!(entry instanceof File) || keep.has(entry.name)) continue
    try {
      entry.delete()
      n++
    } catch {
      // best effort: a leftover file is harmless
    }
  }
  return n
}
