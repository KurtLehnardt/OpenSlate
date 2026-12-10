import type { Driver } from '../db/driver'
import { sweepOrphanMediaFiles } from '../media-files'
import { sweepOrphanRewardImages } from '../reward-image-files'

/**
 * Delete the stored files no row names: reward pictures and photos. Run
 * after a restore (which replaces rows without the release hooks) and once
 * per launch (a crash between copying a file and saving its row). Both
 * sweeps are attempted even if one fails; the first failure is rethrown.
 * Resolves how many files were deleted.
 */
export async function sweepOrphanFiles(d: Driver): Promise<number> {
  let failure: unknown = null
  let n = 0
  for (const sweep of [sweepOrphanRewardImages, sweepOrphanMediaFiles]) {
    try {
      n += await sweep(d)
    } catch (err) {
      failure ??= err
    }
  }
  if (failure) throw failure
  return n
}
