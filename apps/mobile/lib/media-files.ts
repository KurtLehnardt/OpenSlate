/**
 * Photo and video files (issue #175): <documents>/photos/<file_name>.
 *
 * The folder is resolved here at call time; only the file name is stored in
 * the database (media.file_name, checked with isSafeMediaFileName from
 * lib/media). Nothing here throws except storeMediaFile, which reports a
 * user-facing problem, and the folder delete and sweep (see each).
 *
 * Not in plain backups (lib/db/backup.ts); a backup with Include photos on
 * carries the files (lib/backup/archive.ts). A restored row whose file is
 * missing resolves to null here and shows a placeholder.
 *
 * Photo files are the family's only copy, so the sweeps never delete one.
 * A file no media row names (after restoring an older backup, or left by a
 * crash) is MOVED to <documents>/photos-trash/<stamp>/ and purged only after
 * MEDIA_TRASH_DAYS. Restoring a newer backup brings files back: before
 * sweeping, recoverMediaFromTrash moves every file a media row names but
 * photos/ lacks back out of the trash. Only Erase all data deletes photos
 * outright (both folders).
 */
import { Directory, File, Paths } from 'expo-file-system'
import type { Driver } from './db/driver'
import { MEDIA_DIR, MEDIA_TRASH_DAYS, isSafeMediaFileName } from './media'
import { isImportLockHeld } from './photo-import-lock'

export { MEDIA_TRASH_DAYS }

/** Folder under the app's documents directory for unreferenced photo files. */
export const MEDIA_TRASH_DIR = 'photos-trash'

const mediaDir = () => new Directory(Paths.document, MEDIA_DIR)
const trashDir = () => new Directory(Paths.document, MEDIA_TRASH_DIR)
const uriName = (e: File | Directory) => e.uri.replace(/\/+$/, '').split('/').pop() ?? ''

/** Trash subfolder name for `now`, e.g. 20261209T214741123Z (UTC, sortable). */
export function trashStamp(now: Date): string {
  return now.toISOString().replace(/[-:.]/g, '')
}

/** Epoch ms of a trash subfolder name, or null when it is not one. */
export function parseTrashStamp(name: string): number | null {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z$/.exec(name)
  if (!m) return null
  const t = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${m[7]}Z`)
  return Number.isNaN(t) ? null : t
}

/** The trash subfolders, newest first. Unknown entries are left alone. */
function trashFolders(): { dir: Directory; at: number }[] {
  const root = trashDir()
  if (!root.exists) return []
  const out: { dir: Directory; at: number }[] = []
  for (const entry of root.list()) {
    if (!(entry instanceof Directory)) continue
    const at = parseTrashStamp(uriName(entry))
    if (at !== null) out.push({ dir: entry, at })
  }
  return out.sort((a, b) => b.at - a.at)
}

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
  storedThisSession.add(name.toLowerCase())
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

/**
 * Delete the photos folder and the photos trash (Erase all data). Both are
 * attempted; throws the first failure.
 */
export function deleteMediaFolder(): void {
  let failure: unknown = null
  for (const dir of [mediaDir(), trashDir()]) {
    try {
      if (dir.exists) dir.delete()
    } catch (err) {
      failure ??= err
    }
  }
  if (failure) throw failure
}

/**
 * The file names media rows hold, LOWER-CASED, or a throw (then nothing is
 * moved or deleted). Names are compared without case everywhere here: on a
 * case-insensitive file system a row naming 'A.jpg' owns the file listed as
 * 'a.jpg', which must never be swept.
 */
async function referencedNames(d: Driver): Promise<Set<string>> {
  const rows = await d.all<{ file_name: string }>('SELECT file_name FROM media')
  return new Set(rows.map((r) => r.file_name.toLowerCase()))
}

/** The plain files in photos/ that no row names and this process did not store. */
function orphanFiles(keep: Set<string>): File[] {
  const dir = mediaDir()
  if (!dir.exists) return []
  return dir
    .list()
    .filter((e): e is File => {
      if (!(e instanceof File)) return false
      const key = e.name.toLowerCase()
      return !keep.has(key) && !storedThisSession.has(key)
    })
}

/**
 * Move every file in photos/ that no media row names into
 * photos-trash/<trashStamp(now)>/ (after a restore, which replaces media rows
 * without the release hook, and once at launch to catch a crash between
 * copying a file and saving its row). Never deletes a photo. Files stored by
 * this process are kept (see storedThisSession), and so is anything that is
 * not a plain file. Resolves how many files were moved. If the media rows
 * cannot be read nothing is moved; throws only then or when a folder cannot
 * be listed or created.
 */
export async function sweepOrphanMediaFiles(d: Driver, opts: { now?: Date } = {}): Promise<number> {
  const orphans = orphanFiles(await referencedNames(d))
  if (orphans.length === 0) return 0
  const dest = new Directory(trashDir(), trashStamp(opts.now ?? new Date()))
  if (!dest.exists) dest.create({ intermediates: true, idempotent: true })
  let n = 0
  for (const f of orphans) {
    try {
      f.move(new File(dest, f.name))
      n++
    } catch {
      // left in place: a leftover file is harmless and the next sweep retries
    }
  }
  return n
}

/**
 * Move back from photos-trash every file a media row names that photos/
 * lacks (restoring a newer backup after an older one). The newest trashed
 * copy wins. Run before sweepOrphanMediaFiles. Resolves how many files came
 * back; throws only when the media rows cannot be read or a folder cannot be
 * listed or created.
 */
export async function recoverMediaFromTrash(d: Driver): Promise<number> {
  const folders = trashFolders()
  if (folders.length === 0) return 0
  const dir = mediaDir()
  // Lower-cased name -> the name the row holds (the file comes back under it).
  const wanted = new Map<string, string>()
  const present = new Set(
    dir.exists ? dir.list().filter((e): e is File => e instanceof File).map((f) => f.name.toLowerCase()) : []
  )
  const rows = await d.all<{ file_name: string }>('SELECT file_name FROM media')
  for (const { file_name: name } of rows) {
    const key = name.toLowerCase()
    if (isSafeMediaFileName(name) && !present.has(key)) wanted.set(key, name)
  }
  if (wanted.size === 0) return 0
  let n = 0
  for (const { dir: folder } of folders) {
    for (const entry of folder.list()) {
      const name = entry instanceof File ? wanted.get(entry.name.toLowerCase()) : undefined
      if (!name) continue
      if (!dir.exists) dir.create({ intermediates: true, idempotent: true })
      try {
        entry.move(new File(dir, name))
        wanted.delete(name.toLowerCase())
        n++
      } catch {
        // stays in the trash; the next restore or launch retries
      }
    }
  }
  return n
}

/**
 * Delete trash subfolders older than MEDIA_TRASH_DAYS (by the time in their
 * name). Resolves how many folders were deleted; one that cannot be deleted
 * is retried at the next launch.
 */
export function purgeMediaTrash(now: Date = new Date()): number {
  const cutoff = now.getTime() - MEDIA_TRASH_DAYS * 24 * 60 * 60 * 1000
  let n = 0
  for (const { dir, at } of trashFolders()) {
    if (at > cutoff) continue
    try {
      dir.delete()
      n++
    } catch {
      // retried at the next launch
    }
  }
  return n
}

/**
 * Finish an Erase all data whose file part did not complete. Deletes (does not
 * trash) only what existed at the erase: photo files no media row names whose
 * modification time is before `before` (the erase time, epoch ms), and trash
 * folders stamped before it. Anything newer, or a file whose time cannot be
 * read, is kept: it may belong to a household set up or restored since.
 * Every item is attempted; throws if any could not be deleted. Resolves how
 * many photo files were deleted.
 */
export async function deleteUnreferencedMediaFiles(d: Driver, before: number): Promise<number> {
  const orphans = orphanFiles(await referencedNames(d)).filter((f) => {
    const t = f.modificationTime
    return typeof t === 'number' && Number.isFinite(t) && t < before
  })
  let n = 0
  let failed = 0
  for (const f of orphans) {
    try {
      f.delete()
      n++
    } catch {
      failed++
    }
  }
  for (const { dir, at } of trashFolders()) {
    if (at >= before) continue
    try {
      dir.delete()
    } catch {
      failed++
    }
  }
  if (failed > 0) throw new Error(`${failed} photo file(s) or trash folder(s) could not be deleted.`)
  return n
}

/** Tests only: forget the names stored by this process. */
export function resetMediaSessionForTests(): void {
  storedThisSession.clear()
}

/** Folders in the app's caches where the photo picker and the image manipulator leave temporary copies. */
export const PICKER_CACHE_DIRS = ['ImagePicker', 'ImageManipulator'] as const

/**
 * Delete what the photo picker and image manipulator left in <caches>
 * (copies of picked photos, and shrunk copies, whose import was interrupted,
 * e.g. by the app being killed). Run once at launch, before any import can be
 * running. Skipped (resolves 0) while a photo import holds the import lock:
 * its picker copies are in use. Only plain files directly in those two folders
 * are deleted; resolves how many. Never throws.
 */
export function sweepPickerCache(): number {
  if (isImportLockHeld()) return 0
  let n = 0
  for (const name of PICKER_CACHE_DIRS) {
    try {
      const dir = new Directory(Paths.cache, name)
      if (!dir.exists) continue
      for (const entry of dir.list()) {
        if (!(entry instanceof File)) continue
        try {
          entry.delete()
          n++
        } catch {
          // retried at the next launch
        }
      }
    } catch {
      // the system clears its caches when it needs the space
    }
  }
  return n
}
