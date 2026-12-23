/**
 * Plaintext backup copies in the app's Caches folder.
 *
 * "Back up now" writes Caches/openslate-backup-YYYY-MM-DD.json for the share
 * sheet (or, with Include photos, Caches/openslate-backup-YYYY-MM-DD-with-
 * photos.tar and a temporary openslate-backup-archive-part.json), and
 * expo-document-picker (copyToCacheDirectory) copies the picked file to
 * Caches/DocumentPicker/<uuid>.<ext>. A restore of a backup with photos
 * extracts into Caches/openslate-restore-staging/ first. All of these hold
 * the household (and its pictures) in clear text, so each flow deletes its
 * own files when done; eraseAll sweeps whatever a crash left behind, and
 * every launch (while no backup, restore or erase runs) finishes or removes a
 * leftover staging folder and deletes copies older than the launch.
 */
import { Directory, File, Paths } from 'expo-file-system'
import { RESTORE_STAGING_DIR } from './staging'

export const BACKUP_CACHE_FILE = /^openslate-backup-.*\.(json|tar)$/i
export const PICKER_CACHE_DIR = 'DocumentPicker'

/**
 * The folder in the caches where household sharing keeps the invitation QR code PNG
 * (modules/openslate-household-sync/ios/HouseholdSyncSharing.swift, qrFolder). Erase all
 * data deletes it; the module deletes it itself on Stop sharing and Leave.
 */
export const INVITE_QR_CACHE_DIR = 'household-invite'

/** Delete the invitation QR code folder, if there is one (Erase all data; Turn off and Delete the household from iCloud in Settings, Household sharing). */
export function deleteInviteQrCodes(): void {
  const dir = new Directory(Paths.cache, INVITE_QR_CACHE_DIR)
  if (dir.exists) dir.delete()
}
export { RESTORE_STAGING_DIR }

/**
 * Delete a restore staging folder left by a crash or a killed app. Resolves
 * whether one was deleted; throws only if it exists and cannot be deleted.
 * Run at launch, before any restore can be running.
 */
export function sweepRestoreStaging(): boolean {
  const dir = new Directory(Paths.cache, RESTORE_STAGING_DIR)
  if (!dir.exists) return false
  dir.delete()
  return true
}

/** Delete a file if it exists; never throws. Resolves whether it is gone. */
export function deleteFileQuietly(uriOrFile: string | File): boolean {
  try {
    const f = typeof uriOrFile === 'string' ? new File(uriOrFile) : uriOrFile
    if (f.exists) f.delete()
    return !f.exists
  } catch {
    return false
  }
}

/** Write `text` to Caches/`name`, replacing any earlier copy. */
export function writeCacheFile(name: string, text: string): File {
  const file = new File(Paths.cache, name)
  if (file.exists) file.delete()
  file.create()
  file.write(text)
  return file
}

/** The app's tmp folder, found from the Caches uri (<container>/Library/Caches). Null when it does not look like that. */
export function tmpDirUri(cacheUri: string): string | null {
  const m = /^(.*)\/Library\/Caches\/?$/.exec(cacheUri)
  return m ? `${m[1]}/tmp` : null
}

const uriName = (e: File | Directory) => e.uri.replace(/\/+$/, '').split('/').pop() ?? ''

/** When this JS process started (epoch ms). A launch sweep only deletes files older than this. */
export const PROCESS_STARTED_AT = Date.now()

/** True when the file was last modified before `before` (epoch ms); an unreadable time counts as new. */
function olderThan(entry: File, before: number | undefined): boolean {
  if (before === undefined) return true
  try {
    const t = entry.modificationTime
    return typeof t === 'number' && Number.isFinite(t) && t < before
  } catch {
    return false
  }
}

function sweepDir(dir: Directory, match: (name: string) => boolean, before?: number): number {
  if (!dir.exists) return 0
  let n = 0
  for (const entry of dir.list()) {
    if (entry instanceof File && match(entry.name) && olderThan(entry, before) && deleteFileQuietly(entry)) n++
  }
  return n
}

export interface CacheSweepOptions {
  /**
   * Only files modified before this time (epoch ms) are deleted. The launch
   * sweep passes PROCESS_STARTED_AT. This narrows the sweep to older files but
   * is NOT what protects a file in use: picker copies keep the source file's
   * modification time, so a file picked during this launch can look old. That
   * protection comes from the launch sweep running once, when the shell
   * becomes ready, and skipping this step while a backup, restore or erase
   * (lib/backup/busy) or a photo import holds its lock.
   */
  before?: number
  /** Also delete the restore staging folder (default true). */
  staging?: boolean
}

/**
 * Delete what the app left in its temporary folders:
 *   - Caches/openslate-backup-*.json and *.tar (share copies),
 *   - Caches/openslate-restore-staging (restore extraction), unless
 *     `staging` is false,
 *   - EVERY file in Caches/DocumentPicker (restore files and picked reward
 *     pictures; the picker copies any type there),
 *   - every file in tmp/<bundle id>-Inbox (iOS copies for the file picker).
 * Resolves how many files were deleted; throws only if a folder cannot be
 * listed.
 */
export function sweepBackupCacheFiles(opts: CacheSweepOptions = {}): number {
  const { before, staging = true } = opts
  let n =
    sweepDir(Paths.cache, (name) => BACKUP_CACHE_FILE.test(name), before) +
    sweepDir(new Directory(Paths.cache, PICKER_CACHE_DIR), () => true, before) +
    (staging && sweepRestoreStaging() ? 1 : 0)
  const tmp = tmpDirUri(Paths.cache.uri)
  if (tmp) {
    const tmpDir = new Directory(tmp)
    if (tmpDir.exists) {
      for (const entry of tmpDir.list()) {
        if (entry instanceof Directory && /-Inbox$/.test(uriName(entry))) n += sweepDir(entry, () => true, before)
      }
    }
  }
  return n
}
