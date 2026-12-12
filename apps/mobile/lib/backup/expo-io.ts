/**
 * The app's BackupIo (lib/backup/archive.ts) on expo-file-system (SDK 54).
 *
 * Streaming uses File.open(), a FileHandle with readBytes(length),
 * writeBytes(bytes) and a settable `offset` (a seek): on iOS it is
 * Foundation's FileHandle(forUpdating:), so reads and writes are sequential
 * from the current offset and nothing here loads a whole file. No new native
 * module is needed.
 */
import { Directory, File, Paths } from 'expo-file-system'
import { MEDIA_DIR } from '../media'
import { RECIPE_IMAGE_DIR } from '../recipe-image'
import { REWARD_IMAGE_DIR } from '../reward-image'
import type { BackupIo, BackupPaths } from './archive'
import { RESTORE_STAGING_DIR } from './staging'
import type { ReadHandle, WriteHandle } from './tar'

const trim = (uri: string) => uri.replace(/\/+$/, '')

/**
 * A typed array whose view is not its whole buffer is copied first, so the
 * native side never sees bytes outside the view.
 */
const exact = (b: Uint8Array) => (b.byteOffset === 0 && b.byteLength === b.buffer.byteLength ? b : b.slice())

export const expoBackupIo: BackupIo = {
  openRead(uri): ReadHandle {
    const file = new File(uri)
    const h = file.open()
    const size = h.size ?? file.size
    let pos = 0
    return {
      get size() {
        return size
      },
      get position() {
        return pos
      },
      read(length) {
        const bytes = h.readBytes(Math.min(length, Math.max(0, size - pos)))
        pos += bytes.length
        return bytes
      },
      skip(length) {
        pos = Math.min(size, pos + length)
        h.offset = pos
      },
      close() {
        h.close()
      },
    }
  },
  openWrite(uri): WriteHandle {
    const file = new File(uri)
    if (file.exists) file.delete()
    file.create()
    const h = file.open()
    return {
      write: (bytes) => h.writeBytes(exact(bytes)),
      close: () => h.close(),
    }
  },
  writeText(uri, text) {
    const file = new File(uri)
    if (file.exists) file.delete()
    file.create()
    file.write(text)
  },
  readText: (uri) => new File(uri).text(),
  fileSize(uri) {
    const file = new File(uri)
    return file.exists ? file.size : null
  },
  freeBytes() {
    try {
      const n = Paths.availableDiskSpace
      return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null
    } catch {
      return null
    }
  },
  makeDir(uri) {
    const dir = new Directory(uri)
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true })
  },
  remove(uri) {
    const dir = new Directory(uri)
    if (dir.exists) {
      dir.delete()
      return
    }
    const file = new File(uri)
    if (file.exists) file.delete()
  },
  move(from, to) {
    const dest = new File(to)
    if (dest.exists) throw new Error('destination exists')
    new File(from).move(dest)
  },
}

/** The app's folders for backups with photos. */
export function appBackupPaths(): BackupPaths {
  return {
    cache: trim(Paths.cache.uri),
    photos: trim(new Directory(Paths.document, MEDIA_DIR).uri),
    rewardImages: trim(new Directory(Paths.document, REWARD_IMAGE_DIR).uri),
    recipeImages: trim(new Directory(Paths.document, RECIPE_IMAGE_DIR).uri),
    staging: trim(new Directory(Paths.cache, RESTORE_STAGING_DIR).uri),
  }
}

/** Yield to the event loop so the spinner keeps turning during a long copy. */
export const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
