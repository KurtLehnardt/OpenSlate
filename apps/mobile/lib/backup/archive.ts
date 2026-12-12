/**
 * Backups that include photos (issue #207): an uncompressed tar archive.
 *
 *   openslate-backup.json        the plain JSON backup, always the FIRST entry
 *   photos/<file_name>           a file a media row names
 *   reward-images/<file name>    a file a reward's image_url ('file:<name>') names
 *   recipe-images/<file name>    a file a recipe's image_url ('file:<name>') names
 *
 * Photo bytes are copied file to file in chunks (lib/backup/tar.ts, at most
 * CHUNK_BYTES at a time), never held whole in JavaScript memory and never as
 * base64, so memory stays flat on a 2 GB iPad however large the library is.
 * The JSON entry keeps its own MAX_BACKUP_CHARS limit; the archive as a whole
 * gets MAX_ARCHIVE_BYTES, and both writing and restoring check free disk
 * space first.
 *
 * Restore treats the archive as hostile input:
 *   - the reader refuses links, directories, extension headers, unsafe names
 *     (absolute, '..', '\', non-ASCII), bad checksums and truncation;
 *   - a repeated name (ignoring case) or a second JSON entry refuses it;
 *   - a file is written only when its name passes the same safe-name checks
 *     as the rows (isSafeMediaFileName, isSafeRewardImageName), it sits in
 *     photos/, reward-images/ or recipe-images/, and a row of the backup names it; every
 *     other entry is skipped unread;
 *   - files are extracted to a staging folder first and moved into place only
 *     after the database transaction commits. On any failure the staging
 *     folder is removed and nothing on the device has changed.
 *
 * The file system is reached only through BackupIo, so all of this is tested
 * with an in-memory fake (lib/db/testing/fake-backup-io.ts); the app's
 * implementation is lib/backup/expo-io.ts.
 */
import { BackupError, MAX_BACKUP_CHARS, MAX_MEDIA_ROWS, MAX_ROWS_PER_TABLE } from '../db/backup'
import type { Driver } from '../db/driver'
import { MEDIA_DIR, isSafeMediaFileName } from '../media'
import { RECIPE_IMAGE_DIR, recipeImageFileNameOf } from '../recipe-image'
import { REWARD_IMAGE_DIR, isSafeRewardImageName, rewardImageFileNameOf } from '../reward-image'
import { STAGING_COMPLETE_MARKER } from './staging'
import {
  BLOCK,
  CHUNK_BYTES,
  END_BYTES,
  TarError,
  TarReader,
  entryBytes,
  finishArchive,
  isWritableTarPath,
  writeEntry,
  type ReadHandle,
  type WriteHandle,
} from './tar'

/** The file system operations the archive code needs. Uris are plain strings; folders have no trailing '/'. */
export interface BackupIo {
  openRead(uri: string): ReadHandle
  /** Create (or replace) the file and open it for writing. */
  openWrite(uri: string): WriteHandle
  /** Create (or replace) a text file (UTF-8). */
  writeText(uri: string, text: string): void
  readText(uri: string): Promise<string>
  /** Size in bytes, or null when no such file exists. */
  fileSize(uri: string): number | null
  /** Free space on the device in bytes, or null when unknown. */
  freeBytes(): number | null
  /** Create a folder and its parents; succeeds when it exists. */
  makeDir(uri: string): void
  /** Delete a file, or a folder and everything in it. Does nothing when missing. */
  remove(uri: string): void
  /** Move a file. Throws when the destination exists or the source is missing. */
  move(from: string, to: string): void
}

/** Where the archive code reads and writes. */
export interface BackupPaths {
  /** Folder for the share copy and the temporary JSON file. */
  cache: string
  /** <documents>/photos */
  photos: string
  /** <documents>/reward-images */
  rewardImages: string
  /** <documents>/recipe-images */
  recipeImages: string
  /** Restore staging folder (removed after every restore). */
  staging: string
}

export const ARCHIVE_JSON_ENTRY = 'openslate-backup.json'
/** Temporary copy of the JSON while an archive is written (matches BACKUP_CACHE_FILE, so erase sweeps it). */
export const ARCHIVE_JSON_TEMP = 'openslate-backup-archive-part.json'
export const ARCHIVE_MIME_TYPE = 'application/x-tar'

/** Largest archive this app writes or restores. */
export const MAX_ARCHIVE_BYTES = 64 * 1024 ** 3
/** Largest single photo or video accepted from an archive. */
export const MAX_ARCHIVE_PHOTO_BYTES = 4 * 1024 ** 3
/** Largest reward or recipe picture accepted from an archive (the form's cap, with room for old files). */
export const MAX_ARCHIVE_REWARD_IMAGE_BYTES = 8 * 1024 * 1024
/**
 * Most entries an archive may hold: one per media row, one per reward and one
 * per recipe (each table's own cap), the JSON entry, and some slack. A hostile archive of
 * millions of tiny entries is refused here instead of being walked.
 */
export const MAX_ARCHIVE_ENTRIES = MAX_MEDIA_ROWS + 2 * MAX_ROWS_PER_TABLE + 1_000
/** The archive walk yields to the event loop after this many entries. */
export const WALK_YIELD_EVERY = 500
/** Free space kept on the device on top of what a backup or restore needs. */
export const DISK_MARGIN_BYTES = 200 * 1024 * 1024

export const joinUri = (dir: string, name: string) => `${dir.replace(/\/+$/, '')}/${name}`

/** File name for a backup with photos taken at `now`, e.g. openslate-backup-2026-12-05-with-photos.tar. */
export function archiveFileName(now: Date = new Date()): string {
  return `openslate-backup-${now.toISOString().slice(0, 10)}-with-photos.tar`
}

/** Bytes as a short label: '0 KB', '850 KB', '12 MB', '1.4 GB'. */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 KB'
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`
  if (n < 1024 ** 3) return `${Math.round(n / 1024 ** 2)} MB`
  return `${(n / 1024 ** 3).toFixed(1)} GB`
}

const damagedArchive = (what: string) => new BackupError(`This backup is damaged: ${what}.`)

/** Run `fn`, turning a TarError into a BackupError fit to show. */
function asBackupError<T>(fn: () => T): T {
  try {
    return fn()
  } catch (err) {
    if (err instanceof TarError) throw damagedArchive(err.message.charAt(0).toLowerCase() + err.message.slice(1))
    throw err
  }
}

// ---------------------------------------------------------------------------
// Which files
// ---------------------------------------------------------------------------

type Folder = typeof MEDIA_DIR | typeof REWARD_IMAGE_DIR | typeof RECIPE_IMAGE_DIR

export interface ArchiveFile {
  /** Path inside the archive, e.g. photos/abc.jpg. */
  entry: string
  uri: string
  size: number
}

export interface PhotoFiles {
  files: ArchiveFile[]
  /** Rows whose file is not on this device (not included). */
  missing: number
  /** Files whose name is too long for the archive (not included). */
  skipped: number
}

/** Tables (or query results) holding the rows that name files. */
export interface FileRows {
  media?: readonly { file_name?: unknown }[]
  rewards?: readonly { image_url?: unknown }[]
  recipes?: readonly { image_url?: unknown }[]
}

/** The (folder, name) pairs the rows name, each once (ignoring case), names checked. */
function namedFiles(rows: FileRows): { folder: Folder; name: string }[] {
  const out: { folder: Folder; name: string }[] = []
  const seen = new Set<string>()
  const add = (folder: Folder, name: string) => {
    const key = `${folder}/${name.toLowerCase()}`
    if (seen.has(key)) return
    seen.add(key)
    out.push({ folder, name })
  }
  for (const r of rows.media ?? []) if (isSafeMediaFileName(r.file_name)) add(MEDIA_DIR, r.file_name)
  for (const r of rows.rewards ?? []) {
    const name = rewardImageFileNameOf(typeof r.image_url === 'string' ? r.image_url : null)
    if (name) add(REWARD_IMAGE_DIR, name)
  }
  for (const r of rows.recipes ?? []) {
    const name = recipeImageFileNameOf(typeof r.image_url === 'string' ? r.image_url : null)
    if (name) add(RECIPE_IMAGE_DIR, name)
  }
  return out
}

const folderUri = (paths: BackupPaths, folder: Folder) =>
  folder === MEDIA_DIR ? paths.photos : folder === REWARD_IMAGE_DIR ? paths.rewardImages : paths.recipeImages

/** The files a backup with photos would carry for these rows: those present on this device. */
export function photoFilesOf(rows: FileRows, io: BackupIo, paths: BackupPaths): PhotoFiles {
  const result: PhotoFiles = { files: [], missing: 0, skipped: 0 }
  for (const { folder, name } of namedFiles(rows)) {
    const entry = `${folder}/${name}`
    if (!isWritableTarPath(entry)) {
      result.skipped++
      continue
    }
    const uri = joinUri(folderUri(paths, folder), name)
    let size: number | null = null
    try {
      size = io.fileSize(uri)
    } catch {
      size = null
    }
    if (size === null) result.missing++
    else result.files.push({ entry, uri, size })
  }
  return result
}

/** Bytes the photo entries add to a backup (headers and padding included). */
export function photoBytes(files: readonly ArchiveFile[]): number {
  return files.reduce((n, f) => n + entryBytes(f.size), 0)
}

/** Size of the whole archive for a JSON part of `jsonBytes` UTF-8 bytes. */
export function archiveBytes(jsonBytes: number, files: readonly ArchiveFile[]): number {
  return entryBytes(jsonBytes) + photoBytes(files) + END_BYTES
}

export interface PhotoEstimate {
  /** Files that would be included. */
  count: number
  /** Extra bytes a backup with photos takes. */
  bytes: number
}

/** The estimate Settings shows next to the Include photos switch, from the live rows. */
export async function estimatePhotoBackup(d: Driver, io: BackupIo, paths: BackupPaths): Promise<PhotoEstimate> {
  const media = await d.all<{ file_name: string }>('SELECT file_name FROM media')
  const rewards = await d.all<{ image_url: string | null }>("SELECT image_url FROM rewards WHERE image_url LIKE 'file:%'")
  const recipes = await d.all<{ image_url: string | null }>("SELECT image_url FROM recipes WHERE image_url LIKE 'file:%'")
  const { files } = photoFilesOf({ media, rewards, recipes }, io, paths)
  return { count: files.length, bytes: photoBytes(files) }
}

// ---------------------------------------------------------------------------
// Write
// ---------------------------------------------------------------------------

export interface WriteArchiveOptions {
  archiveUri: string
  /** Temporary JSON file (removed when done). */
  jsonUri: string
  text: string
  files: readonly ArchiveFile[]
  /** Archive mtime for every entry, seconds. */
  mtime?: number
  chunkBytes?: number
  /** Awaited between files, so the UI can update during a long copy. */
  tick?: () => Promise<void>
}

export interface WriteArchiveResult {
  /** Photo and picture files written. */
  written: number
  /** Files that disappeared while the backup was written (left out). */
  vanished: number
}

function copyFileEntry(io: BackupIo, sink: WriteHandle, entry: string, uri: string, opts: WriteArchiveOptions): void {
  const src = io.openRead(uri)
  try {
    writeEntry(sink, entry, src.size, src, { mtime: opts.mtime, chunkBytes: opts.chunkBytes })
  } finally {
    src.close()
  }
}

/**
 * Write the archive: the JSON (through a temporary file, so the text is
 * encoded natively) and then every file, each copied in chunks. A partial
 * archive is removed on failure; the temporary JSON always is.
 */
export async function writeBackupArchive(io: BackupIo, opts: WriteArchiveOptions): Promise<WriteArchiveResult> {
  const result: WriteArchiveResult = { written: 0, vanished: 0 }
  let ok = false
  try {
    io.writeText(opts.jsonUri, opts.text)
    const sink = io.openWrite(opts.archiveUri)
    try {
      copyFileEntry(io, sink, ARCHIVE_JSON_ENTRY, opts.jsonUri, opts)
      io.remove(opts.jsonUri)
      for (const f of opts.files) {
        await opts.tick?.()
        // A photo deleted since the list was made is left out, not an error.
        if (io.fileSize(f.uri) === null) {
          result.vanished++
          continue
        }
        copyFileEntry(io, sink, f.entry, f.uri, opts)
        result.written++
      }
      finishArchive(sink)
    } finally {
      sink.close()
    }
    ok = true
    return result
  } finally {
    io.remove(opts.jsonUri)
    if (!ok) io.remove(opts.archiveUri)
  }
}

// ---------------------------------------------------------------------------
// Restore
// ---------------------------------------------------------------------------

/** True when the file starts with a ustar header (a backup with photos), false for anything else (plain JSON). */
export function isArchiveFile(io: BackupIo, uri: string): boolean {
  const src = io.openRead(uri)
  try {
    if (src.size < BLOCK) return false
    const h = src.read(BLOCK)
    const magic = [0x75, 0x73, 0x74, 0x61, 0x72, 0] // 'ustar\0'
    return h.length === BLOCK && magic.every((b, i) => h[257 + i] === b)
  } finally {
    src.close()
  }
}

/** Files a restore wants: lower-cased archive path -> where it goes (under the name the row holds). */
export type WantedFiles = Map<string, { folder: Folder; name: string }>

/** The files the rows of a validated backup name. */
export function wantedFilesOf(rows: FileRows): WantedFiles {
  const out: WantedFiles = new Map()
  for (const f of namedFiles(rows)) out.set(`${f.folder}/${f.name}`.toLowerCase(), f)
  return out
}

/** The JSON backup text from the archive's first entry (copied through the staging folder). */
export async function readArchiveBackupText(io: BackupIo, archiveUri: string, paths: BackupPaths): Promise<string> {
  const size = io.fileSize(archiveUri)
  if (size !== null && size > MAX_ARCHIVE_BYTES) throw new BackupError('This file is too large to be an OpenSlate backup.')
  io.remove(paths.staging)
  io.makeDir(paths.staging)
  const jsonUri = joinUri(paths.staging, ARCHIVE_JSON_ENTRY)
  const src = io.openRead(archiveUri)
  try {
    asBackupError(() => {
      const r = new TarReader(src)
      const first = r.next()
      if (!first || first.path !== ARCHIVE_JSON_ENTRY) throw new BackupError('This file is not an OpenSlate backup.')
      if (first.size > MAX_BACKUP_CHARS) throw new BackupError('This file is too large to be an OpenSlate backup.')
      const sink = io.openWrite(jsonUri)
      try {
        r.copyTo(sink)
      } finally {
        sink.close()
      }
    })
  } finally {
    src.close()
  }
  try {
    return await io.readText(jsonUri)
  } finally {
    io.remove(jsonUri)
  }
}

interface WalkEntry {
  path: string
  size: number
  /** Set when a row of the backup names this file. */
  wanted: { folder: Folder; name: string } | null
}

/**
 * Walk every entry after the JSON, applying the hostile-archive rules, and
 * call `onWanted` for each file a row names (with the reader positioned at
 * its body). Everything else is skipped unread. Memory stays bounded by the
 * rows: only names a row asks for are remembered (to refuse a repeated one),
 * and an archive with more than MAX_ARCHIVE_ENTRIES entries is refused.
 * `tick` is awaited every WALK_YIELD_EVERY entries.
 */
async function walkArchive(
  io: BackupIo,
  archiveUri: string,
  wanted: WantedFiles,
  onWanted: (e: WalkEntry, reader: TarReader) => void | Promise<void>,
  tick?: () => Promise<void>
): Promise<void> {
  const src = io.openRead(archiveUri)
  try {
    const r = new TarReader(src)
    const step = () => asBackupError(() => r.next())
    const first = step()
    if (!first || first.path !== ARCHIVE_JSON_ENTRY) throw new BackupError('This file is not an OpenSlate backup.')
    const seen = new Set<string>()
    let count = 1
    for (let e = step(); e; e = step()) {
      if (++count > MAX_ARCHIVE_ENTRIES) throw damagedArchive('it holds too many files')
      if (count % WALK_YIELD_EVERY === 0) await tick?.()
      const key = e.path.toLowerCase()
      if (key === ARCHIVE_JSON_ENTRY) throw damagedArchive('two files in it have the same name')
      const parts = e.path.split('/')
      if (parts.length !== 2) continue
      const [folder, name] = parts
      const isPhoto = folder === MEDIA_DIR && isSafeMediaFileName(name)
      // Reward and recipe pictures share the name rule and the size cap.
      const isPicture = (folder === REWARD_IMAGE_DIR || folder === RECIPE_IMAGE_DIR) && isSafeRewardImageName(name)
      if (!isPhoto && !isPicture) continue
      const want = wanted.get(key) ?? null
      if (!want) continue
      if (seen.has(key)) throw damagedArchive('two files in it have the same name')
      seen.add(key)
      if (e.size > (isPhoto ? MAX_ARCHIVE_PHOTO_BYTES : MAX_ARCHIVE_REWARD_IMAGE_BYTES)) {
        throw damagedArchive(`a file in it is too large (${name.slice(0, 40)})`)
      }
      await onWanted({ path: e.path, size: e.size, wanted: want }, r)
    }
  } finally {
    src.close()
  }
}

export interface ArchiveScan {
  /** Wanted files in the archive that a restore extracts. */
  files: number
  /** Their total size (what the restore needs in free space). */
  bytes: number
  /** Wanted files already on this device with the same size: not extracted again. */
  present: number
}

/**
 * True when the file a row names is already on this device with this size
 * (restoring on the same iPad): it is the same picture (names are unique
 * ids), so it is neither extracted again nor counted against free space.
 */
function alreadyPresent(io: BackupIo, paths: BackupPaths, want: { folder: Folder; name: string }, size: number): boolean {
  try {
    return io.fileSize(joinUri(folderUri(paths, want.folder), want.name)) === size
  } catch {
    return false
  }
}

/** Check the whole archive (headers only; bodies are skipped by seeking) and count what a restore would keep. */
export async function scanArchive(
  io: BackupIo,
  archiveUri: string,
  paths: BackupPaths,
  wanted: WantedFiles,
  opts: { tick?: () => Promise<void> } = {}
): Promise<ArchiveScan> {
  const scan: ArchiveScan = { files: 0, bytes: 0, present: 0 }
  await walkArchive(
    io,
    archiveUri,
    wanted,
    (e) => {
      if (alreadyPresent(io, paths, e.wanted!, e.size)) {
        scan.present++
        return
      }
      scan.files++
      scan.bytes += e.size
    },
    opts.tick
  )
  return scan
}

/** True when `bytes` (plus the margin) fit in the free space; unknown free space counts as enough. */
export function hasRoomFor(io: BackupIo, bytes: number): boolean {
  let free: number | null = null
  try {
    free = io.freeBytes()
  } catch {
    free = null
  }
  return free === null || free >= bytes + DISK_MARGIN_BYTES
}

export function notEnoughSpaceMessage(bytes: number): string {
  return `There is not enough free space on this iPad (about ${formatBytes(bytes + DISK_MARGIN_BYTES)} is needed). Free up some space, then try again.`
}

export interface StagedFile {
  from: string
  folder: Folder
  name: string
}

/**
 * Copy every wanted file into the staging folder (in chunks), checking free
 * space before each. A file already on the device with the same size is
 * skipped (see alreadyPresent). Throws BackupError on anything wrong; the caller removes
 * the staging folder whatever happens.
 */
export async function extractArchive(
  io: BackupIo,
  archiveUri: string,
  paths: BackupPaths,
  wanted: WantedFiles,
  opts: { chunkBytes?: number; tick?: () => Promise<void> } = {}
): Promise<StagedFile[]> {
  const staged: StagedFile[] = []
  const made = new Set<string>()
  await walkArchive(io, archiveUri, wanted, async (e, r) => {
    await opts.tick?.()
    if (alreadyPresent(io, paths, e.wanted!, e.size)) return
    if (!hasRoomFor(io, e.size)) throw new BackupError(notEnoughSpaceMessage(e.size))
    const { folder, name } = e.wanted!
    const dir = joinUri(paths.staging, folder)
    if (!made.has(dir)) {
      io.makeDir(dir)
      made.add(dir)
    }
    const to = joinUri(dir, name)
    const sink = io.openWrite(to)
    try {
      asBackupError(() => r.copyTo(sink, opts.chunkBytes ?? CHUNK_BYTES))
    } finally {
      sink.close()
    }
    staged.push({ from: to, folder, name })
  }, opts.tick)
  io.makeDir(paths.staging)
  io.writeText(joinUri(paths.staging, STAGING_COMPLETE_MARKER), '1')
  return staged
}

export interface PlaceResult {
  /** Files moved into photos/ or reward-images/. */
  placed: number
  /** Files already on the device under that name (kept as they are). */
  kept: number
  /** Files that could not be moved (the row shows a placeholder). */
  failed: number
}

/**
 * After the database commit: move each staged file to its folder. A file
 * already there under that name is kept (names are unique ids, so it is the
 * same picture). Never throws.
 */
export function placeStagedFiles(io: BackupIo, paths: BackupPaths, staged: readonly StagedFile[]): PlaceResult {
  const result: PlaceResult = { placed: 0, kept: 0, failed: 0 }
  const made = new Set<string>()
  for (const f of staged) {
    try {
      const dir = folderUri(paths, f.folder)
      const to = joinUri(dir, f.name)
      if (io.fileSize(to) !== null) {
        result.kept++
        continue
      }
      if (!made.has(dir)) {
        io.makeDir(dir)
        made.add(dir)
      }
      io.move(f.from, to)
      result.placed++
    } catch {
      result.failed++
    }
  }
  return result
}
