/**
 * Recipe picture files (issue #170): <documents>/recipe-images/<name>.
 *
 * Only the file name is stored (lib/recipe-image). A picture is the family's
 * own, so like photos it is never deleted when it stops being used: it is
 * MOVED to <documents>/photos-trash/<stamp>/recipe-images/<name> and purged
 * with its trash folder after MEDIA_TRASH_DAYS (lib/media-files). Restoring
 * a newer backup moves back the files its rows name. Only Erase all data
 * deletes the folder outright (and the trash, with the photos').
 *
 * Nothing here throws except storeRecipeImage (a user-facing problem), the
 * folder delete and the two sweeps (see each).
 */
import { STORED_IMAGE_TOO_BIG_MESSAGE } from './media-limits'
import { Directory, File, Paths } from 'expo-file-system'
import type { Driver } from './db/driver'
import { MEDIA_TRASH_DIR, trashStamp } from './media-files'
import { isSafeRewardImageName, isWithinImageSizeCap } from './reward-image'
import { RECIPE_IMAGE_DIR, recipeImageFileNameOf } from './recipe-image'

const imagesDir = () => new Directory(Paths.document, RECIPE_IMAGE_DIR)
const trashRoot = () => new Directory(Paths.document, MEDIA_TRASH_DIR)
const uriName = (e: File | Directory) => e.uri.replace(/\/+$/, '').split('/').pop() ?? ''

/**
 * Names stored by this process. The sweep never moves them: the form copies
 * the file first and saves the recipe right after, and a sweep in between
 * (a restore) must not take it.
 */
const storedThisSession = new Set<string>()

/** The stored file for `name`, or null when the name is not a safe bare name. */
function fileFor(name: string): File | null {
  return isSafeRewardImageName(name) ? new File(imagesDir(), name) : null
}

/** Local uri for a stored name, or null when the name is bad or the file is gone (e.g. after a restore). */
export function recipeImageUri(name: string): string | null {
  try {
    const f = fileFor(name)
    return f && f.exists ? f.uri : null
  } catch {
    return null
  }
}

/**
 * Copy a shrunk picture (a cache file) to recipe-images/<name>. Rechecks the
 * size of the copy; a copy over the cap is deleted and reported. Returns the
 * stored name. Save the recipe right after; until then the file is protected
 * from the sweep for the rest of this session.
 */
export function storeRecipeImage(sourceUri: string, name: string): string {
  const dest = fileFor(name)
  if (!dest) throw new Error('Invalid picture name.')
  const dir = imagesDir()
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true })
  storedThisSession.add(name.toLowerCase())
  new File(sourceUri).copy(dest)
  if (!isWithinImageSizeCap(dest.size)) {
    deleteRecipeImageFile(name)
    throw new Error(STORED_IMAGE_TOO_BIG_MESSAGE)
  }
  return name
}

/** Delete one stored picture by name (a save that failed); never throws. True when it is gone. */
export function deleteRecipeImageFile(name: string): boolean {
  try {
    const f = fileFor(name)
    if (!f) return false
    if (f.exists) f.delete()
    return !f.exists
  } catch {
    return false
  }
}

function trashFolderFor(now: Date): Directory {
  const dest = new Directory(trashRoot(), trashStamp(now), RECIPE_IMAGE_DIR)
  if (!dest.exists) dest.create({ intermediates: true, idempotent: true })
  return dest
}

/** Move one stored picture to the photos trash; never throws. True when it is no longer in recipe-images/ (also when it was already gone). */
export function trashRecipeImageFile(name: string, now: Date = new Date()): boolean {
  try {
    const f = fileFor(name)
    if (!f) return false
    if (!f.exists) return true
    f.move(new File(trashFolderFor(now), name))
    return true
  } catch {
    return false
  }
}

/** Trash the file a stored image_url value points at (no-op for none or anything else). */
export function trashRecipeImageValue(value: string | null | undefined, now?: Date): void {
  const name = recipeImageFileNameOf(value)
  if (name) trashRecipeImageFile(name, now)
}

/**
 * After a recipe's row was written: trash the picture `value` named, unless
 * some recipe row still names it (two rows can share a file after a restore).
 * Never throws; a picture left in place is moved by the next sweep if unused.
 */
export async function trashRecipeImageValueIfUnused(d: Driver, value: string | null | undefined, now?: Date): Promise<void> {
  const name = recipeImageFileNameOf(value)
  if (!name) return
  try {
    if ((await referencedNames(d)).has(name.toLowerCase())) return
  } catch {
    return
  }
  trashRecipeImageFile(name, now)
}

/** Delete the whole recipe-images folder (Erase all data). Throws if it exists and cannot be deleted. */
export function deleteRecipeImagesFolder(): void {
  const dir = imagesDir()
  if (dir.exists) dir.delete()
}

/** Lower-cased names the recipes hold, or a throw (then nothing is moved). */
async function referencedNames(d: Driver): Promise<Map<string, string>> {
  // No LIKE filter: the parse trims, so ' file:x.jpg' names x.jpg too (as the reward sweep reads it).
  const rows = await d.all<{ image_url: string | null }>('SELECT image_url FROM recipes')
  const out = new Map<string, string>()
  for (const r of rows) {
    const name = recipeImageFileNameOf(r.image_url)
    if (name) out.set(name.toLowerCase(), name)
  }
  return out
}

/**
 * Move every file in recipe-images/ that no recipe names into the photos
 * trash (after a restore, which replaces recipes without any hook, and once
 * at launch to catch a crash between copying a file and saving its recipe).
 * Never deletes a picture. Files stored by this process are kept. Resolves
 * how many files were moved. If the recipes cannot be read nothing is moved;
 * throws only then or when a folder cannot be listed or created.
 */
export async function sweepOrphanRecipeImages(d: Driver, opts: { now?: Date } = {}): Promise<number> {
  const dir = imagesDir()
  if (!dir.exists) return 0
  const keep = await referencedNames(d)
  const orphans = dir.list().filter((e): e is File => {
    if (!(e instanceof File)) return false
    const key = e.name.toLowerCase()
    return !keep.has(key) && !storedThisSession.has(key)
  })
  if (orphans.length === 0) return 0
  const dest = trashFolderFor(opts.now ?? new Date())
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
 * Move back from the photos trash every file a recipe names that
 * recipe-images/ lacks (restoring a newer backup after an older one). The
 * newest trashed copy wins. Run before sweepOrphanRecipeImages. Resolves how
 * many files came back; throws only when the recipes cannot be read or a
 * folder cannot be listed or created.
 */
export async function recoverRecipeImagesFromTrash(d: Driver): Promise<number> {
  const root = trashRoot()
  if (!root.exists) return 0
  const dir = imagesDir()
  const present = new Set(
    dir.exists ? dir.list().filter((e): e is File => e instanceof File).map((f) => f.name.toLowerCase()) : []
  )
  const wanted = new Map<string, string>()
  for (const [key, name] of await referencedNames(d)) if (!present.has(key)) wanted.set(key, name)
  if (wanted.size === 0) return 0
  // Newest stamp first (the stamp sorts as time).
  const stamps = root
    .list()
    .filter((e): e is Directory => e instanceof Directory)
    .sort((a, b) => uriName(b).localeCompare(uriName(a)))
  let n = 0
  for (const stamp of stamps) {
    const folder = new Directory(stamp, RECIPE_IMAGE_DIR)
    if (!folder.exists) continue
    for (const entry of folder.list()) {
      const name = entry instanceof File ? wanted.get(entry.name.toLowerCase()) : undefined
      if (!name) continue
      try {
        if (!dir.exists) dir.create({ intermediates: true, idempotent: true })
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
 * Finish an Erase all data whose file part did not complete: delete (not
 * trash) the pictures no recipe names whose modification time is before
 * `before` (the erase time, epoch ms). Anything newer, or a file whose time
 * cannot be read, is kept: it may belong to a recipe saved since. Throws if
 * any could not be deleted. Resolves how many files were deleted. (The trash
 * folders are deleted by lib/media-files.deleteUnreferencedMediaFiles.)
 */
export async function deleteUnreferencedRecipeImages(d: Driver, before: number): Promise<number> {
  const dir = imagesDir()
  if (!dir.exists) return 0
  const keep = await referencedNames(d)
  let n = 0
  let failed = 0
  for (const e of dir.list()) {
    if (!(e instanceof File) || keep.has(e.name.toLowerCase()) || storedThisSession.has(e.name.toLowerCase())) continue
    const t = e.modificationTime
    if (typeof t !== 'number' || !Number.isFinite(t) || t >= before) continue
    try {
      e.delete()
      n++
    } catch {
      failed++
    }
  }
  if (failed > 0) throw new Error(`${failed} recipe picture(s) could not be deleted.`)
  return n
}

/** Tests only: forget the names stored by this process. */
export function resetRecipeImageSessionForTests(): void {
  storedThisSession.clear()
}
