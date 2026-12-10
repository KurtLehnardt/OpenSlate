/**
 * Photo and video files (issue #175): <documents>/photos/<file_name>.
 *
 * The folder is resolved here at call time; only the file name is stored in
 * the database (media.file_name, checked with isSafeMediaFileName from
 * lib/media). Nothing here throws except storeMediaFile, which reports a
 * user-facing problem, and the folder delete and sweep (see each).
 *
 * Not in backups (lib/db/backup.ts): a restored row whose file is missing
 * resolves to null here and shows a placeholder. Erase all data deletes the
 * whole folder; a restore and every launch sweep files no row names.
 */
import { Directory, File, Paths } from 'expo-file-system'
import type { Driver } from './db/driver'
import { MEDIA_DIR, isSafeMediaFileName } from './media'

const mediaDir = () => new Directory(Paths.document, MEDIA_DIR)

/**
 * Names stored by this process. The sweep never deletes them: an import
 * copies the file first and inserts its row right after, and a sweep that ran
 * in between must not take the file. A file left by a crash between the copy
 * and the insert belongs to an earlier process and is swept at the next launch.
 */
const storedThisSession = new Set<string>()

/** The stored file for `name`, or null when the name is not a safe bare name. */
function fileFor(name: string): File | null {
  return isSafeMediaFileName(name) ? new File(mediaDir(), name) : null
}

/** Local uri for a stored name, or null when the name is bad or the file is gone (e.g. after a restore). */
export function mediaFileUri(name: string): string | null {
  try {
    const f = fileFor(name)
    return f && f.exists ? f.uri : null
  } catch {
    return null
  }
}

/**
 * Copy a picked file to photos/<name> (name from mediaFileName in lib/media)
 * and return the stored name. Insert the media row right after; until then
 * the file is protected from the sweep for the rest of this session.
 */
export function storeMediaFile(sourceUri: string, name: string): string {
  const dest = fileFor(name)
  if (!dest) throw new Error('Invalid photo file name.')
  const dir = mediaDir()
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true })
  storedThisSession.add(name)
  new File(sourceUri).copy(dest)
  return name
}

/** Delete one stored file by name; never throws. True when it is gone. */
export function deleteMediaFile(name: string): boolean {
  try {
    const f = fileFor(name)
    if (!f) return false
    if (f.exists) f.delete()
    return !f.exists
  } catch {
    return false
  }
}

/** Delete the whole photos folder (Erase all data). Throws if it exists and cannot be deleted. */
export function deleteMediaFolder(): void {
  const dir = mediaDir()
  if (dir.exists) dir.delete()
}

/**
 * Delete every file in photos/ that no media row names (after a restore,
 * which replaces media rows without the release hook, and once at launch to
 * catch a crash between copying a file and saving its row). Files stored by
 * this process are kept (see storedThisSession), and so is anything that is
 * not a plain file. Resolves how many files were deleted. If the media rows
 * cannot be read nothing is deleted; throws only then or when the folder
 * cannot be listed.
 */
export async function sweepOrphanMediaFiles(d: Driver): Promise<number> {
  const dir = mediaDir()
  if (!dir.exists) return 0
  const rows = await d.all<{ file_name: string }>('SELECT file_name FROM media')
  const keep = new Set(rows.map((r) => r.file_name))
  let n = 0
  for (const entry of dir.list()) {
    if (!(entry instanceof File) || keep.has(entry.name) || storedThisSession.has(entry.name)) continue
    try {
      entry.delete()
      n++
    } catch {
      // best effort: a leftover file is harmless
    }
  }
  return n
}

/** Tests only: forget the names stored by this process. */
export function resetMediaSessionForTests(): void {
  storedThisSession.clear()
}
