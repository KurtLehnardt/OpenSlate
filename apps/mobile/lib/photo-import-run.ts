/**
 * Runs one photo import (issue #176): copy each checked item into
 * <documents>/photos, then save its row right away.
 *
 * The file system and database are passed in (PhotoImportDeps) so this runs
 * under vitest with the node SQLite driver. The app binds them to
 * storeMediaFile / deleteMediaFile (lib/media-files) and repos.media.create.
 *
 * Photos are handled strictly one at a time (a loop of awaits): a big photo is
 * shrunk, copied, saved, and its temporary files are deleted before the next
 * one is opened, so at most one decoded photo is in memory on a 2 GB iPad.
 *
 * Post-commit file pattern, as for reward pictures: the file is copied first
 * and the row follows at once. A file stored by the running app is never swept
 * in between (lib/media-files storedThisSession); if the row cannot be saved
 * the file is deleted here, and a crash between the two leaves a file the
 * next launch moves to photos-trash. One failing item never stops the rest.
 */
import { mediaFileName } from './media'
import { PHOTO_UNREADABLE_REASON, importRoom, planImport, type ImportResult, type PickedAsset, type SkippedItem } from './photo-import'
import type { MediaCreate } from './db/repos/types'

export interface PhotoImportDeps {
  newId(): string
  /** The size of a picked item whose size the picker did not report. */
  readSize(uri: string): Promise<{ width: number; height: number }>
  /** Copy a picked file into photos/<name>; throws on failure. */
  storeFile(sourceUri: string, name: string): string
  deleteFile(name: string): boolean
  /**
   * Shrink the photo at `uri` to `target` (same aspect ratio) and save it as a
   * JPEG in a temporary file; resolves that file and its size. Must free the
   * decoded image before it resolves. Throws when the photo cannot be decoded.
   */
  downscale(uri: string, target: { width: number; height: number }): Promise<{ uri: string; width: number; height: number }>
  /** Delete a temporary copy (the picker's, or a shrunk one); must not throw. */
  discardTemp(uri: string): void
  /** Items the household already has (media rows). */
  countExisting(): Promise<number>
  createRow(input: MediaCreate): Promise<unknown>
}

export interface PhotoImportOptions {
  householdId: string
  /** Album the photos land in; null for none (All photos only). */
  albumId: string | null
  /** Called before each item starts: done items so far, and how many will be copied. */
  onProgress?: (done: number, total: number) => void
  /** Checked before each item; true stops the import (items already added stay). */
  isCancelled?: () => boolean
  now?: Date
}

const errorText = (err: unknown) => (err instanceof Error && err.message ? err.message : 'It could not be added.')

export async function runPhotoImport(
  deps: PhotoImportDeps,
  picked: readonly PickedAsset[],
  opts: PhotoImportOptions
): Promise<ImportResult> {
  try {
    // Fill in sizes the picker left out, so the size limit can be checked.
    const assets: PickedAsset[] = []
    for (const a of picked) {
      if (a.width && a.height) {
        assets.push(a)
        continue
      }
      try {
        const size = await deps.readSize(a.uri)
        assets.push({ ...a, width: size.width, height: size.height })
      } catch {
        assets.push({ ...a, width: 0, height: 0 })
      }
    }

    const plan = planImport(assets, importRoom(await deps.countExisting()), opts.now)
    const skipped: SkippedItem[] = [...plan.skipped]
    let imported = 0
    let cancelled = false

    for (let i = 0; i < plan.items.length; i++) {
      if (opts.isCancelled?.()) {
        cancelled = true
        break
      }
      opts.onProgress?.(i, plan.items.length)
      const item = plan.items[i]
      let name: string | null = null
      let shrunkUri: string | null = null
      try {
        let source = item.uri
        let { width, height } = item
        if (item.downscale) {
          try {
            const out = await deps.downscale(item.uri, item.downscale)
            shrunkUri = out.uri
            source = out.uri
            if (out.width > 0 && out.height > 0) ({ width, height } = out)
          } catch {
            // Only a photo that fails to decode is refused.
            skipped.push({ label: item.label, reason: PHOTO_UNREADABLE_REASON })
            continue
          }
        }
        name = mediaFileName(deps.newId(), item.ext)
        const stored = deps.storeFile(source, name)
        await deps.createRow({
          household_id: opts.householdId,
          album_id: opts.albumId,
          type: 'photo',
          file_name: stored,
          width,
          height,
          taken_at: item.takenAt,
        })
        imported++
      } catch (err) {
        // No row, so a copied (or half-copied) file would be an orphan.
        if (name) deps.deleteFile(name)
        skipped.push({ label: item.label, reason: errorText(err) })
      } finally {
        if (shrunkUri) deps.discardTemp(shrunkUri)
      }
    }
    opts.onProgress?.(imported, plan.items.length)
    return { imported, total: picked.length, skipped, cancelled }
  } finally {
    for (const a of picked) {
      try {
        deps.discardTemp(a.uri)
      } catch {
        // best effort: the system clears its cache
      }
    }
  }
}
