/**
 * Plaintext backup copies in the app's Caches folder.
 *
 * "Back up now" writes Caches/openslate-backup-YYYY-MM-DD.json for the share
 * sheet, and expo-document-picker (copyToCacheDirectory) copies the picked
 * file to Caches/DocumentPicker/<uuid>.json. Both hold the whole household in
 * clear text, so each flow deletes its own file when done and eraseAll sweeps
 * whatever a crash left behind.
 */
import { Directory, File, Paths } from 'expo-file-system'

export const BACKUP_CACHE_FILE = /^openslate-backup-.*\.json$/i
export const PICKER_CACHE_DIR = 'DocumentPicker'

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

function sweepDir(dir: Directory, match: (name: string) => boolean): number {
  if (!dir.exists) return 0
  let n = 0
  for (const entry of dir.list()) {
    if (entry instanceof File && match(entry.name) && deleteFileQuietly(entry)) n++
  }
  return n
}

/**
 * Delete every cached backup copy: Caches/openslate-backup-*.json and
 * Caches/DocumentPicker/*.json. Resolves how many files were deleted; throws
 * only if a folder cannot be listed.
 */
export function sweepBackupCacheFiles(): number {
  return (
    sweepDir(Paths.cache, (name) => BACKUP_CACHE_FILE.test(name)) +
    sweepDir(new Directory(Paths.cache, PICKER_CACHE_DIR), (name) => /\.json$/i.test(name))
  )
}
