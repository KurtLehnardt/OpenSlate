/**
 * Photos and pictures in household sync (docs/specs/household-sync.md section 9,
 * phase 5): the queue of `File` records, one per file a synced row names.
 *
 * Rows and files sync together but apart: a media row (kind `photo`, its
 * `file_name`), or a reward's or a recipe's `file:<name>` picture (kinds `reward`
 * and `recipe`), goes as a `Row` record like any row; its file goes as the `File`
 * record `file:<kind>:<name>` with a CKAsset. The zone change feed carries File
 * records without their asset (the native module leaves the asset key out), and
 * this queue sends and fetches each asset with a request of its own after the
 * cycle's push, so a large library never blocks row sync.
 *
 * The queue lives in sync_files (schema v12, device-only), one entry per file:
 *   - `upload`: a synced row names it and the file is here; its record is not saved.
 *   - `download`: a synced row names it and the file is not here. With
 *     system_fields the File record is in iCloud ("Downloading"); without, its
 *     device has not shared it yet ("Not shared yet": Include photos and videos is
 *     off there, or it has not uploaded it yet).
 *   - `done`: the file is here and its record in iCloud.
 *   - `too_large`: over MAX_SYNC_FILE_BYTES. The device that has it saves a File
 *     record without an asset, whose `bytes` tell the other devices why it stays
 *     there ("Too large to share").
 *
 * Rules (section 9):
 *   - A file is queued for upload once a row that names it is in iCloud (a live
 *     sync_records entry: pushed, or pulled), and for download when such a row is
 *     here without its file. With Include photos and videos off (kv
 *     sync.includeFiles '0') this device uploads nothing; it still downloads.
 *   - A name must pass isSafeMediaFileName (photos) or isSafeRewardImageName
 *     (pictures): a File record with any other name is never noted or downloaded,
 *     and the destination is always <documents>/<folder>/<name>, which the native
 *     module checks again (it writes nowhere else).
 *   - When no row here names a file any more (its row was deleted here or
 *     elsewhere, or a picture was replaced), and no record waiting in quarantine
 *     names it, its File record is deleted from iCloud and its entry dropped. The
 *     local file is left to the existing sweeps, which only look at local rows.
 *   - iCloud storage full (quotaExceeded) on an upload stops the uploads: pushes
 *     pause, pulls and downloads go on (8.9).
 *
 * Nothing here runs unless the engine runs a cycle, which needs sync on (G1), and
 * every write checks the sync epoch first (8.10).
 */
import type { Driver } from '../db/driver'
import { KV_KEYS } from '../db/kv-keys'
import { MEDIA_DIR, isSafeMediaFileName } from '../media'
import { MAX_VIDEO_BYTES } from '../media-limits'
import { FILE_STATE_LABELS, fileShareStateOf, type FileShareState } from '../picture-elsewhere'
import { RECIPE_IMAGE_DIR, recipeImageFileNameOf } from '../recipe-image'
import { REWARD_IMAGE_DIR, isSafeRewardImageName, rewardImageFileNameOf } from '../reward-image'
import { makeStamp } from './stamps'
import { assertEpoch, kvRead, kvWrite } from './state'
import {
  RECORD_TYPES,
  SyncTransportError,
  type FileFields,
  type FileKind,
  type RemoteRecord,
  type SaveFileResult,
  type SyncTransport,
  type ZoneRef,
} from './types'

/**
 * The largest file that is shared (owner decision, section 19: 100 MB). Videos are
 * capped at MAX_VIDEO_BYTES when they are added, so in practice nothing is too large;
 * the rule stays for files stored before that cap.
 */
export const MAX_SYNC_FILE_BYTES = MAX_VIDEO_BYTES

export const FILE_KINDS: readonly FileKind[] = ['photo', 'reward', 'recipe']

/** The table whose rows name each kind of file. */
export const FILE_TABLE: Readonly<Record<FileKind, 'media' | 'rewards' | 'recipes'>> = { photo: 'media', reward: 'rewards', recipe: 'recipes' }

/** The folder under the app's documents directory that holds each kind. */
export const FILE_FOLDER: Readonly<Record<FileKind, string>> = { photo: MEDIA_DIR, reward: REWARD_IMAGE_DIR, recipe: RECIPE_IMAGE_DIR }

/** Uploads and downloads per cycle at most, so a large library never makes one cycle long; the rest goes next cycle. */
export const FILES_PER_CYCLE = 12

/** The file step of one cycle stops starting transfers after this long, so row sync never waits minutes (#345 M5). */
export const FILE_STEP_BUDGET_MS = 60_000

/** Bytes one cycle uploads at most (after its first file), for the same reason. */
export const FILE_UPLOAD_BUDGET_BYTES = 150 * 1024 * 1024

/** A transfer refused this many times waits until the app is updated (the quarantine recheck resets it) or its file changes state. */
export const MAX_FILE_ATTEMPTS = 5

/** Answers that say "not now", not "not this file": a later cycle tries again, and they are not counted as attempts. */
export const TRANSIENT_FILE_CODES: ReadonlySet<string> = new Set(['serverRejectedRequest', 'batchRequestFailed', 'assetFileModified', 'diskFull'])

/** What a tile shows for a file that is not on this device while sharing is on (lib/picture-elsewhere.ts reads it for the tiles). */
export { FILE_STATE_LABELS, type FileShareState }

/** The files this device holds: their sizes, and where the native module reads and writes them. */
export interface SyncFileStore {
  /** The size in bytes of this device's copy of the file, or null when it is not here. */
  size(kind: FileKind, name: string): Promise<number | null>
  /** The file's absolute path (or file:// URL) inside the app's documents folder: <documents>/<FILE_FOLDER[kind]>/<name>. */
  path(kind: FileKind, name: string): string
  /**
   * Makes the folder of `kind` when it is missing, right before a download (the native module never creates one,
   * so a download that ends after Erase all data writes nothing).
   */
  prepare?(kind: FileKind): Promise<void>
}

/** Whether `name` is a safe bare name for a file of `kind` (8.6): photos by isSafeMediaFileName, pictures by the picture check. */
export function isSafeSyncFileName(kind: FileKind, name: unknown): name is string {
  if (typeof name !== 'string') return false
  return kind === 'photo' ? isSafeMediaFileName(name) : isSafeRewardImageName(name)
}

export function fileRecordName(kind: FileKind, name: string): string {
  return `file:${kind}:${name}`
}

/** 'file:<kind>:<name>' with a known kind and a safe name, or null (such a record is never noted or downloaded). */
export function parseFileRecordName(recordName: string): { kind: FileKind; name: string } | null {
  const m = /^file:(photo|reward|recipe):(.+)$/.exec(recordName)
  if (!m) return null
  const kind = m[1] as FileKind
  return isSafeSyncFileName(kind, m[2]) ? { kind, name: m[2] } : null
}

/** Include photos and videos (kv sync.includeFiles): on unless '0'. */
export async function includesFiles(d: Driver): Promise<boolean> {
  return (await kvRead(d, KV_KEYS.syncIncludeFiles)) !== '0'
}

export async function setIncludeFiles(d: Driver, on: boolean): Promise<void> {
  await kvWrite(d, KV_KEYS.syncIncludeFiles, on ? '1' : '0')
}

/** A row's picture file name for kind `reward` or `recipe` (`file:<name>`, safe), or null. */
function pictureName(kind: FileKind, value: unknown): string | null {
  if (typeof value !== 'string') return null
  return kind === 'reward' ? rewardImageFileNameOf(value) : recipeImageFileNameOf(value)
}

/**
 * The files rows here name: every row (`synced` false), or only rows that are in
 * iCloud (`synced`: a live sync_records entry). Keys are `<kind>:<name>`.
 */
async function namedFiles(d: Driver, synced: boolean): Promise<Map<string, { kind: FileKind; name: string }>> {
  const out = new Map<string, { kind: FileKind; name: string }>()
  const join = (table: string) =>
    synced ? `JOIN sync_records s ON s.table_name = '${table}' AND s.row_id = x.id AND s.deleted = 0` : ''
  for (const r of await d.all<{ file_name: string }>(`SELECT x.file_name FROM media x ${join('media')}`)) {
    if (isSafeSyncFileName('photo', r.file_name)) out.set(`photo:${r.file_name}`, { kind: 'photo', name: r.file_name })
  }
  for (const kind of ['reward', 'recipe'] as const) {
    const table = FILE_TABLE[kind]
    for (const r of await d.all<{ image_url: string }>(`SELECT x.image_url FROM ${table} x ${join(table)} WHERE x.image_url LIKE '%file:%'`)) {
      const name = pictureName(kind, r.image_url)
      if (name) out.set(`${kind}:${name}`, { kind, name })
    }
  }
  return out
}

interface Entry {
  kind: FileKind
  name: string
  state: 'upload' | 'download' | 'done' | 'too_large'
  system_fields: string | null
  attempts: number
}

const keyOf = (e: { kind: string; name: string }) => `${e.kind}:${e.name}`

/** A File record's size from its plain `bytes` field; a record without a readable size counts as too large. */
function recordBytes(rec: RemoteRecord): number {
  const b = rec.fields.bytes
  return typeof b === 'number' && Number.isFinite(b) && b >= 0 ? b : Number.POSITIVE_INFINITY
}

/**
 * In the apply transaction of a pull, a reconcile or a join: the File records the
 * feed carried, and the deletions of File records. Unsafe names are ignored. A
 * record over the cap marks the file `too_large`; any other record makes a waiting
 * download "Downloading" and an upload this device still owed `done` (another device
 * shared the same file). A deleted record leaves the file not in iCloud: an entry
 * that had it goes back to `upload` (the queue checks the file is here, and drops
 * the entry when no row names it).
 */
export async function noteFileRecords(t: Driver, records: readonly RemoteRecord[], deletions: readonly string[]): Promise<void> {
  for (const rec of records) {
    if (rec.type !== RECORD_TYPES.file) continue
    const f = parseFileRecordName(rec.name)
    if (!f || rec.fields.kind !== f.kind || rec.fields.name !== f.name) continue
    const tooLarge = recordBytes(rec) > MAX_SYNC_FILE_BYTES
    const cur = await t.get<Entry>('SELECT kind, name, state, system_fields, attempts FROM sync_files WHERE kind = ? AND name = ?', [f.kind, f.name])
    if (!cur) {
      await t.run(`INSERT INTO sync_files (kind, name, state, system_fields) VALUES (?, ?, ?, ?)`, [f.kind, f.name, tooLarge ? 'too_large' : 'download', rec.systemFields])
      continue
    }
    // A file this device has is in iCloud now; one it lacks waits for the asset, or stays on its device when too large.
    const next = cur.state === 'done' || cur.state === 'upload' ? 'done' : tooLarge ? 'too_large' : 'download'
    await t.run('UPDATE sync_files SET state = ?, system_fields = ?, attempts = CASE WHEN state = ? THEN attempts ELSE 0 END WHERE kind = ? AND name = ?', [
      next,
      rec.systemFields,
      next,
      f.kind,
      f.name,
    ])
  }
  for (const name of deletions) {
    const f = parseFileRecordName(name)
    if (!f) continue
    await t.run(
      `UPDATE sync_files SET system_fields = NULL, attempts = 0, state = CASE state WHEN 'done' THEN 'upload' ELSE state END WHERE kind = ? AND name = ?`,
      [f.kind, f.name]
    )
  }
}

/** What a tile shows for a file this device does not have while sharing is on (section 9). */
export async function fileShareState(d: Driver, kind: FileKind, name: string): Promise<FileShareState> {
  return fileShareStateOf(await d.get<{ state: string; system_fields: string | null }>('SELECT state, system_fields FROM sync_files WHERE kind = ? AND name = ?', [kind, name]))
}

/** The file states of many names at once (the Photos grid and the screensaver). */
export async function fileShareStates(d: Driver, kind: FileKind): Promise<Map<string, FileShareState>> {
  const out = new Map<string, FileShareState>()
  for (const e of await d.all<{ name: string; state: string; system_fields: string | null }>('SELECT name, state, system_fields FROM sync_files WHERE kind = ?', [kind])) {
    out.set(e.name, fileShareStateOf(e))
  }
  return out
}

/** Counts for the Household sharing screen: files waiting to go up or come down, and files too large to share. */
export async function fileCounts(d: Driver): Promise<{ uploading: number; downloading: number; tooLarge: number }> {
  const rows = await d.all<{ state: string; n: number }>('SELECT state, count(*) AS n FROM sync_files GROUP BY state')
  const n = (s: string) => rows.find((r) => r.state === s)?.n ?? 0
  return { uploading: n('upload'), downloading: n('download'), tooLarge: n('too_large') }
}

export interface FileSyncOptions {
  db: Driver
  transport: SyncTransport
  store: SyncFileStore
  now: () => Date
  deviceId: () => Promise<string>
  emit: (table: string) => void
  /** Records a batch of deletions carries at most. */
  batchSize: number
  perCycle?: number
  /** Whether a file request may begin now; asked right before each one. */
  allowed: () => boolean
}

/** Why the file step stopped the uploads: iCloud storage full pauses pushes (8.9). */
export interface FileStepResult {
  stop?: { code: string; retryAfterSeconds?: number }
}

/** The file step of a cycle (section 9), run by the engine after its push. */
export class FileSync {
  private readonly o: FileSyncOptions
  private readonly perCycle: number

  constructor(o: FileSyncOptions) {
    this.o = o
    this.perCycle = o.perCycle ?? FILES_PER_CYCLE
  }

  private tx(epoch: string, body: (t: Driver) => Promise<void>): Promise<void> {
    return this.o.db.tx(async (t) => {
      await assertEpoch(t, epoch)
      await body(t)
    })
  }

  /**
   * One run: queue what the rows name, delete the records of files no row names
   * (`uploads` only: not while the push is stopped), upload (`uploads`, and Include
   * photos and videos on), then download. `guard` reads the epoch before every
   * transport call and throws when it changed. A whole-call failure throws, as for
   * any transport call of the cycle; quotaExceeded on an upload ends the uploads
   * and is returned, so the downloads still run. When `allowed` turns false, no
   * further request begins: the entries keep their state, nothing is counted as a
   * failure, and the next run goes on with them.
   */
  async run(zone: ZoneRef, epoch: string, guard: () => Promise<void>, opts: { uploads: boolean }): Promise<FileStepResult> {
    const touched = new Set<string>()
    const startedAt = this.o.now().getTime()
    await this.queue(epoch)
    let stop: FileStepResult['stop']
    if (opts.uploads) {
      await this.deleteUnnamed(zone, epoch, guard)
      if (await includesFiles(this.o.db)) stop = await this.uploads(zone, epoch, guard, startedAt)
    }
    await this.downloads(zone, epoch, guard, touched, startedAt)
    for (const table of touched) this.o.emit(table)
    return stop ? { stop } : {}
  }

  /** Entries for the files synced rows name that have none: `upload` when the file is here, `download` otherwise. */
  private async queue(epoch: string): Promise<void> {
    const named = await namedFiles(this.o.db, true)
    const entries = new Map((await this.o.db.all<Entry>('SELECT kind, name, state, system_fields, attempts FROM sync_files')).map((e) => [keyOf(e), e]))
    const inserts: { kind: FileKind; name: string; state: Entry['state'] }[] = []
    const updates: { kind: FileKind; name: string; state: Entry['state'] }[] = []
    for (const [key, f] of named) {
      const e = entries.get(key)
      if (e && e.state !== 'download') continue
      // A waiting download whose file is here now (recovered from the trash, or another way) is done or to upload.
      const size = await this.o.store.size(f.kind, f.name)
      if (e) {
        if (size !== null) updates.push({ ...f, state: e.system_fields !== null ? 'done' : size > MAX_SYNC_FILE_BYTES ? 'too_large' : 'upload' })
        continue
      }
      inserts.push({ ...f, state: size === null ? 'download' : size > MAX_SYNC_FILE_BYTES ? 'too_large' : 'upload' })
    }
    if (inserts.length === 0 && updates.length === 0) return
    await this.tx(epoch, async (t) => {
      for (const f of inserts) await t.run('INSERT INTO sync_files (kind, name, state) VALUES (?, ?, ?) ON CONFLICT (kind, name) DO NOTHING', [f.kind, f.name, f.state])
      for (const f of updates) await t.run('UPDATE sync_files SET state = ?, attempts = 0 WHERE kind = ? AND name = ?', [f.state, f.kind, f.name])
    })
  }

  /**
   * The File records of files no row here names, and no record waiting in
   * quarantine names: deleted from iCloud (a delete of a record that is gone counts
   * as done), and their entries dropped.
   */
  private async deleteUnnamed(zone: ZoneRef, epoch: string, guard: () => Promise<void>): Promise<void> {
    const named = await namedFiles(this.o.db, false)
    const entries = await this.o.db.all<Entry>('SELECT kind, name, state, system_fields, attempts FROM sync_files')
    const unnamed: Entry[] = []
    for (const e of entries) {
      if (named.has(keyOf(e))) continue
      // A row this device cannot apply yet may name it: its file stays in iCloud.
      const waiting = await this.o.db.get(`SELECT 1 FROM sync_quarantine WHERE table_name = ? AND instr(data, ?) > 0 LIMIT 1`, [FILE_TABLE[e.kind], e.name])
      if (!waiting) unnamed.push(e)
    }
    if (unnamed.length === 0) return
    const local = unnamed.filter((e) => e.system_fields === null)
    if (local.length > 0) await this.tx(epoch, async (t) => this.drop(t, local))
    const inCloud = unnamed.filter((e) => e.system_fields !== null)
    for (let i = 0; i < inCloud.length; i += this.o.batchSize) {
      const batch = inCloud.slice(i, i + this.o.batchSize)
      await guard()
      if (!this.o.allowed()) return
      const res = await this.o.transport.modifyAtomic(
        zone,
        batch.map((e) => ({ kind: 'delete' as const, name: fileRecordName(e.kind, e.name) }))
      )
      const deleted = new Set(res.deleted)
      const gone = batch.filter((e) => deleted.has(fileRecordName(e.kind, e.name)))
      if (gone.length > 0) await this.tx(epoch, async (t) => this.drop(t, gone))
      // A refused deletion is tried again next cycle; it never stops the batches after it.
    }
  }

  private async drop(t: Driver, entries: readonly Entry[]): Promise<void> {
    for (const e of entries) await t.run('DELETE FROM sync_files WHERE kind = ? AND name = ?', [e.kind, e.name])
  }

  private async uploads(zone: ZoneRef, epoch: string, guard: () => Promise<void>, startedAt: number): Promise<FileStepResult['stop']> {
    // Fewest failed attempts first, so a file that keeps failing never holds back the others.
    const due = await this.o.db.all<Entry>(
      `SELECT kind, name, state, system_fields, attempts FROM sync_files
        WHERE ((state = 'upload') OR (state = 'too_large' AND system_fields IS NULL)) AND attempts < ?
        ORDER BY attempts, kind, name LIMIT ?`,
      [MAX_FILE_ATTEMPTS, this.perCycle]
    )
    const deviceId = await this.o.deviceId()
    let sent = 0
    for (const [i, e] of due.entries()) {
      if (i > 0 && (sent >= FILE_UPLOAD_BUDGET_BYTES || this.o.now().getTime() - startedAt >= FILE_STEP_BUDGET_MS)) break
      const size = await this.o.store.size(e.kind, e.name)
      if (size === null) {
        // Gone from this device meanwhile (or never here): wait for it from another device.
        await this.tx(epoch, async (t) => {
          await t.run(`UPDATE sync_files SET state = 'download', attempts = 0 WHERE kind = ? AND name = ?`, [e.kind, e.name])
        })
        continue
      }
      const tooLarge = size > MAX_SYNC_FILE_BYTES
      if (!tooLarge) sent += size
      const fields: FileFields = { kind: e.kind, name: e.name, bytes: size, stamp: makeStamp(this.o.now().toISOString(), deviceId) }
      await guard()
      if (!this.o.allowed()) break
      let res: SaveFileResult
      try {
        res = await this.o.transport.saveFile(zone, fields, e.system_fields, tooLarge ? null : this.o.store.path(e.kind, e.name))
      } catch (err) {
        if (err instanceof SyncTransportError && err.code === 'quotaExceeded') {
          return err.retryAfterSeconds === undefined ? { code: err.code } : { code: err.code, retryAfterSeconds: err.retryAfterSeconds }
        }
        throw err
      }
      await this.tx(epoch, async (t) => {
        if (res.ok) {
          await t.run('UPDATE sync_files SET state = ?, system_fields = ?, attempts = 0, last_error = NULL WHERE kind = ? AND name = ?', [
            tooLarge ? 'too_large' : 'done',
            res.systemFields,
            e.kind,
            e.name,
          ])
        } else if (res.server) {
          // Another device shared the same file (a household restored from one backup on two devices): it is in iCloud.
          await t.run('UPDATE sync_files SET state = ?, system_fields = ?, attempts = 0, last_error = NULL WHERE kind = ? AND name = ?', [
            tooLarge ? 'too_large' : 'done',
            res.server.systemFields,
            e.kind,
            e.name,
          ])
        } else if (res.code === 'unknownItem') {
          // The record this device saved was deleted meanwhile: save it again as a new one.
          await t.run('UPDATE sync_files SET system_fields = NULL, attempts = attempts + 1, last_error = ? WHERE kind = ? AND name = ?', [res.code, e.kind, e.name])
        } else {
          await this.noteFailure(t, e, res.code)
        }
      })
    }
    return undefined
  }

  /** A transfer this file refused: counted, unless the answer only says "not now". */
  private async noteFailure(t: Driver, e: Entry, code: string): Promise<void> {
    const counts = TRANSIENT_FILE_CODES.has(code) ? 0 : 1
    await t.run('UPDATE sync_files SET attempts = attempts + ?, last_error = ? WHERE kind = ? AND name = ?', [counts, code, e.kind, e.name])
  }

  private async downloads(zone: ZoneRef, epoch: string, guard: () => Promise<void>, touched: Set<string>, startedAt: number): Promise<void> {
    // Only files a synced row here names: never one that only a record waiting in quarantine names (a damaged or
    // colliding record), nor one no row names. Fewest failed attempts first.
    const named = await namedFiles(this.o.db, true)
    // A file whose record this device never saw (no system fields) is tried once too, as a safety net for a
    // record the feed did not bring here: unknownItem then marks it, and it waits for its record to be seen.
    const due = (
      await this.o.db.all<Entry>(
        `SELECT kind, name, state, system_fields, attempts FROM sync_files
          WHERE state = 'download' AND (system_fields IS NOT NULL OR last_error IS NULL) AND attempts < ?
          ORDER BY system_fields IS NULL, attempts, kind, name`,
        [MAX_FILE_ATTEMPTS]
      )
    )
      .filter((e) => isSafeSyncFileName(e.kind, e.name) && named.has(keyOf(e)))
      .slice(0, this.perCycle)
    for (const [i, e] of due.entries()) {
      if (i > 0 && this.o.now().getTime() - startedAt >= FILE_STEP_BUDGET_MS) break
      // A file of that name here is never overwritten: it is here already (#345 M1).
      const here = await this.o.store.size(e.kind, e.name)
      if (here !== null) {
        await this.tx(epoch, async (t) => {
          await t.run(`UPDATE sync_files SET state = 'done', attempts = 0, last_error = NULL WHERE kind = ? AND name = ?`, [e.kind, e.name])
        })
        touched.add(FILE_TABLE[e.kind])
        continue
      }
      await this.o.store.prepare?.(e.kind)
      await guard()
      if (!this.o.allowed()) break
      const res = await this.o.transport.downloadFile(zone, fileRecordName(e.kind, e.name), this.o.store.path(e.kind, e.name))
      // The device is out of space: no more downloads this cycle (the file is not to blame, nothing is counted).
      const full = !res.ok && res.code === 'diskFull'
      await this.tx(epoch, async (t) => {
        if (res.ok) {
          await t.run(`UPDATE sync_files SET state = 'done', attempts = 0, last_error = NULL WHERE kind = ? AND name = ?`, [e.kind, e.name])
          touched.add(FILE_TABLE[e.kind])
        } else if (res.code === 'unknownItem') {
          // The record is gone: not in iCloud ("Not shared yet") until a device saves it again.
          await t.run(`UPDATE sync_files SET system_fields = NULL, attempts = 0, last_error = ? WHERE kind = ? AND name = ?`, [res.code, e.kind, e.name])
        } else if (res.code === 'assetNotAvailable') {
          // A record without an asset: its device keeps the file (too large to share).
          await t.run(`UPDATE sync_files SET state = 'too_large', attempts = 0, last_error = ? WHERE kind = ? AND name = ?`, [res.code, e.kind, e.name])
          touched.add(FILE_TABLE[e.kind])
        } else {
          await this.noteFailure(t, e, res.code)
        }
      })
      if (full) break
    }
  }
}

/** The tables that joined the synced set in phase 5. */
const MEDIA_TABLES = ['albums', 'media'] as const

/**
 * Albums and media join this device's sync here (the first upload, a Replace, a
 * join): they cover these tables, so nothing logged before is to be dropped.
 */
export async function markMediaBaseline(t: Driver): Promise<void> {
  const high = (await t.get<{ s: number }>('SELECT coalesce(max(seq), 0) AS s FROM change_log'))!.s
  await kvWrite(t, KV_KEYS.syncMediaBaseline, String(high))
}

/**
 * The start of the one-time upload of albums and media (section 9) on a device that
 * synced before phase 5, like the first upload (8.1 step 6): at its first cycle on a
 * shape 3 build, before the pull, every albums and media entry logged up to the log's
 * end is dropped. They were logged while these tables were outside the synced set and
 * describe no version in iCloud: replayed, a deletion of a row this device had only as
 * a copy (a restore of another device's backup) would delete that device's photo
 * everywhere, with no question asked, and an old edit would overwrite its album. So no
 * photo in iCloud is ever deleted or changed because of an entry from before phase 5.
 * The pull that follows brings what iCloud has, and logUnsentMediaRows then sends the
 * rows iCloud does not have. Returns whether it ran.
 */
export async function startMediaBaseline(t: Driver): Promise<boolean> {
  if ((await kvRead(t, KV_KEYS.syncMediaBaseline)) !== null) return false
  const high = (await t.get<{ s: number }>('SELECT coalesce(max(seq), 0) AS s FROM change_log'))!.s
  await t.run(`DELETE FROM change_log WHERE seq <= ? AND table_name IN (${MEDIA_TABLES.map(() => '?').join(', ')})`, [high, ...MEDIA_TABLES])
  await kvWrite(t, KV_KEYS.syncMediaBaseline, String(high))
  return true
}

/**
 * The one-time upload of albums and media rows (section 9), after the cycle's pull:
 * a row of albums or media that is not in iCloud (no sync_records entry, nor a version
 * of it waiting in quarantine here) and has no pending change gets a log entry, so the
 * push sends it like any row, in foreign-key order. A row in iCloud, or pulled from
 * it, is never sent by it; a row that another device's copy already put in iCloud is
 * pulled first, so that copy stands. Rows whose entries the baseline dropped, and rows
 * whose entries went missing otherwise, reach iCloud this way, once.
 */
export async function logUnsentMediaRows(t: Driver): Promise<number> {
  let logged = 0
  for (const table of MEDIA_TABLES) {
    const unsent = await t.all<{ id: string }>(
      `SELECT x.id FROM ${table} x
        WHERE NOT EXISTS (SELECT 1 FROM sync_records s WHERE s.table_name = '${table}' AND s.row_id = x.id)
          AND NOT EXISTS (SELECT 1 FROM sync_quarantine q WHERE q.table_name = '${table}' AND q.row_id = x.id)`
    )
    if (unsent.length === 0) continue
    const pending = new Set((await t.all<{ row_id: string }>(`SELECT DISTINCT row_id FROM change_log WHERE table_name = ?`, [table])).map((r) => r.row_id))
    for (const r of unsent) {
      if (pending.has(r.id)) continue
      await t.run(`INSERT INTO change_log (table_name, row_id, op) VALUES (?, ?, 'U')`, [table, r.id])
      logged++
    }
  }
  return logged
}
