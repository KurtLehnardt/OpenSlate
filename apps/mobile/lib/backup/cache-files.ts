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
 * every launch removes a leftover staging folder.
 */
import { Directory, File, Paths } from 'expo-file-system'

export const BACKUP_CACHE_FILE = /^openslate-backup-.*\.(json|tar)$/i
export const PICKER_CACHE_DIR = 'DocumentPicker'
/** Caches folder a restore of a backup with photos extracts into (lib/backup/archive.ts). */
export const RESTORE_STAGING_DIR = 'openslate-restore-staging'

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

function sweepDir(dir: Directory, match: (name: string) => boolean): number {
  if (!dir.exists) return 0
  let n = 0
  for (const entry of dir.list()) {
    if (entry instanceof File && match(entry.name) && deleteFileQuietly(entry)) n++
  }
  return n
}

/**
 * Delete what the app left in its temporary folders:
 *   - Caches/openslate-backup-*.json and *.tar (share copies),
 *   - Caches/openslate-restore-staging (restore extraction),
 *   - EVERY file in Caches/DocumentPicker (restore files and picked reward
 *     pictures; the picker copies any type there),
 *   - every file in tmp/<bundle id>-Inbox (iOS copies for the file picker).
 * Resolves how many files were deleted; throws only if a folder cannot be
 * listed.
 */
export function sweepBackupCacheFiles(): number {
  let n =
    sweepDir(Paths.cache, (name) => BACKUP_CACHE_FILE.test(name)) +
    sweepDir(new Directory(Paths.cache, PICKER_CACHE_DIR), () => true) +
    (sweepRestoreStaging() ? 1 : 0)
  const tmp = tmpDirUri(Paths.cache.uri)
  if (tmp) {
    const tmpDir = new Directory(tmp)
    if (tmpDir.exists) {
      for (const entry of tmpDir.list()) {
        if (entry instanceof Directory && /-Inbox$/.test(uriName(entry))) n += sweepDir(entry, () => true)
      }
    }
  }
  return n
}
