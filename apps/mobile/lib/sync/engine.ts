/**
 * The household sync engine (docs/specs/household-sync.md sections 7, 8, 11,
 * 12.4): push, pull, the resumable first upload and Replace, reconcile after
 * an expired change token, and join. Pure TypeScript over a Driver and a
 * SyncTransport, so it runs under vitest in node against FakeCloudKit.
 *
 * The app builds it in one place: lib/sync/runtime.ts, bound to the platform and
 * the CloudKit transport by components/sync/syncRuntime.ts, and only in a build
 * made with OPENSLATE_ICLOUD_SYNC=1. Nothing calls CloudKit until a person turns
 * sync on (G1).
 *
 * Every transaction a cycle runs (apply, acknowledge, conflict resolution,
 * quarantine recheck, upload marker) first checks that sync is still on under
 * the epoch the cycle started with, and the cycle reads the epoch again before
 * every transport call (8.10). A join is guarded by the busy lock and its own
 * token instead (12.4).
 *
 * Phase 5 (section 9): albums and media are synced rows like any other, and a
 * cycle ends with the file step (./files.ts) when the engine is given the
 * device's files: File records of the photos and pictures synced rows name,
 * uploaded and downloaded one by one after the push.
 */
import { INGREDIENT_KEY_VERSION } from '@skylite/shared'
import { emit as busEmit, emitAll as busEmitAll } from '../db/bus'
import type { Driver } from '../db/driver'
import { KV_KEYS } from '../db/kv-keys'
import { columnsOf, validateRow, isValidRecordName, BackupError, type BackupRow } from '../db/row-validator'
import { endBackupJob, tryStartBackupJob } from '../backup/busy'
import { pantryNameKey } from '../pantry-key'
import { seriesEndBound } from '../recurrence'
import { applyBatch, ForeignKeyCheckError, householdDay, type ApplyEnv, type ApplyInput, type ApplyResult, type Fold, type MasterChoice } from './apply'
import {
  DEFAULT_CODEC,
  MEDIA_SYNC_SHAPE,
  encodeRow,
  holdBackReason,
  isSyncTable,
  parseRecordName,
  readRowRecord,
  recordName,
  SYNC_PROTOCOL_VERSION,
  SYNC_TABLES,
  tableOrder,
  upgradeRow,
  type SyncCodec,
} from './codec'
import { FileSync, logUnsentMediaRows, markMediaBaseline, noteFileRecords, startMediaBaseline, type SyncFileStore } from './files'
import { CASCADE_CHILDREN, NATURAL_KEYS, NATURAL_KEY_TABLES } from './merge'
import { seriesVersion, type SeriesVersion } from './series'
import { addMs, compareStamps, EPOCH_ISO, isStamp, makeStamp, maxIso, nextStamp, stampTime } from './stamps'
import {
  addInflight,
  assertEpoch,
  clearInflight,
  compactTombstones,
  currentEpoch,
  deleteLogEntries,
  dropReplaceDeletions,
  EpochChangedError,
  forgetSends,
  heldBackRecords,
  isFirstUpload,
  kvDelete,
  kvRead,
  kvReadJson,
  kvWrite,
  kvWriteJson,
  MAX_RETRY_WAIT_MS,
  newEpoch,
  noteFirstUpload,
  noteOverrideMasters,
  noteReplacing,
  noteSeriesBase,
  readFollowedDeletions,
  readHeldBack,
  readInflight,
  readKeptBack,
  readOverrideMasters,
  readReplaceLeft,
  readReplaceZone,
  readStatus,
  readTokens,
  readUploadMarker,
  readZone,
  settleDecidedByPerson,
  STALE_UPLOAD_MS,
  turnOffSync,
  uploadStopped,
  waitsForReplace,
  writeFollowedDeletions,
  writeReplaceLeft,
  writeStatus,
  type HeldBackEntry,
  type LogEntry,
  type OffNotice,
  type PauseReason,
  type RefusedDeletion,
  type ReplaceZone,
  type StoredZone,
  type UploadMarker,
} from './state'
import {
  NOTHING_SAVED_CODES,
  PERMANENT_RECORD_CODES,
  RETRYABLE_CODES,
  RECORD_TYPES,
  SyncTransportError,
  ZONE_NAME,
  type BatchOp,
  type MetaFields,
  type ModifyResult,
  type RemoteRecord,
  type RowFields,
  type SyncTransport,
  type ZoneRef,
} from './types'

/** Records per atomic batch (4.2): CloudKit takes about 400 per request. */
export const BATCH_SIZE = 200
/** The largest atomic group the upload sends (Replace movers that take each other's keys): one CloudKit request. */
export const MAX_GROUP = 400
/** A deletion CloudKit refuses for good on this many cycles that sent it pauses the device (8.1 step 3). */
export const REFUSED_DELETION_CYCLES = 3
/** The tables in which only one row can have a place (8.5): those with a natural key, and the chores done. */
const PLACE_TABLES: ReadonlySet<string> = new Set([...NATURAL_KEY_TABLES, 'task_completions'])
/** A deletion this device derived is sent on a fetch of the zone at most this old (8.1 step 2, #407, #411). */
export const FRESH_FETCH_MS = 5_000
/** Fetches in a row made for that, before the deletion goes on the last one whatever its age. */
export const REFRESH_PULLS = 2
/** Records per page of the zone change feed. */
export const PAGE_SIZE = 400
/** The upload heartbeat is refreshed at most this often (8.1 step 6). */
export const HEARTBEAT_MS = 60_000
export { STALE_UPLOAD_MS }

export interface SyncEngineOptions {
  db: Driver
  transport: SyncTransport
  now?: () => Date
  /** The app build (held-back records and the quarantine recheck key on it). */
  build?: string
  /** The iOS version (the quarantine recheck keys on it, 8.6). */
  osVersion?: string
  /** Tests play another build's shape and row upgrades with it. */
  codec?: SyncCodec
  /** A stricter per-row rule (tests play an older, stricter build with it). */
  extraValidate?: ApplyEnv['extraValidate']
  emit?: (table: string) => void
  emitAll?: () => void
  batchSize?: number
  pageSize?: number
  /** The largest atomic group a Replace sends (default MAX_GROUP; tests make it small). */
  maxGroup?: number
  /** The join's busy lock (lib/backup/busy.ts, job 'join'). */
  joinLock?: { tryStart(): boolean; end(): void }
  /** Called after a commit for each row a natural-key collision or fold deleted (tests check that no row is lost). */
  onFold?: (fold: Fold) => void
  /** Called after a commit for each override edit that took, or kept, a master it could not compare (8.3, #347; tests count them). */
  onMasterChoice?: (choice: MasterChoice) => void
  /** This device's photo and picture files (phase 5): with them, a cycle ends with the file step (./files.ts). */
  files?: SyncFileStore
  /** Uploads and downloads per cycle at most (tests make it small). */
  filesPerCycle?: number
}

export type CycleResult =
  | { kind: 'off' }
  /** Sync was turned off, erased or joined while the cycle ran: it stopped and wrote nothing more. */
  | { kind: 'stopped' }
  | { kind: 'ok'; applied: number; pushed: number }
  | { kind: 'paused'; reason: PauseReason }
  | { kind: 'turned_off'; notice: OffNotice }
  | { kind: 'error'; code: string; retryAfterSeconds?: number }
  /** A first upload or Replace finished (the marker is gone). */
  | { kind: 'uploaded' }

export type TurnOnResult =
  | { kind: 'already_on' }
  | { kind: 'no_account'; status: string }
  | { kind: 'no_household' }
  | { kind: 'not_owner' }
  /** Sync is on and the upload belongs to the scheduler (the marker exists). */
  | { kind: 'uploading'; mode: 'first' | 'replace' }
  /** The zone has a ready household: Use the household in iCloud (join) or Replace (11.2). */
  | { kind: 'choose'; zone: ZoneRef; householdId: string }
  /** Another device is uploading, or it is not known yet that it stopped (#434): try again later; nothing changed. */
  | { kind: 'busy' }
  /**
   * An upload stopped before it finished, and other devices may use the household (7.2 step 4): offer to merge, or to
   * use the household in iCloud when it is another one than here, and Replace. `mine`: this device's own upload (#432).
   */
  | { kind: 'stalled'; zone: ZoneRef; householdId: string; mine: boolean }
  /** Merge: the zone has another household than this device, so nothing was changed. */
  | { kind: 'other_household' }
  | { kind: 'update_required' }
  /** Another device claimed Meta at the same time: go back to the choice. */
  | { kind: 'conflict' }

export type JoinResult =
  | { kind: 'joined'; quarantined: number }
  | { kind: 'busy' }
  /** Cancelled or turned off during the join: nothing was written. */
  | { kind: 'cancelled' }
  | { kind: 'not_ready' }
  | { kind: 'update_required' }
  /** The households record named by Meta fails validation here (7.4 step 3). */
  | { kind: 'household_invalid'; detail: string }
  /** Meta names another household than the one the person was asked about (another device ran Replace meanwhile): nothing was written. */
  | { kind: 'changed' }
  /** The person was asked about a device with no household, and it has one by now (a restore finished meanwhile): nothing was written (#479). */
  | { kind: 'household_here' }

interface Ctx {
  epoch: string
  zone: StoredZone
}

interface PushItem {
  name: string
  table: string
  id: string
  /** Highest change_log seq of the row at or below `high`. */
  seq: number
  op: BatchOp
  /** The stamp a save carries. */
  stamp: string
  /** events: exceptions after their series masters. */
  child: boolean
  /** events: the record name of an exception's master (recurrence_parent_id). */
  master?: string | null
  /** events: a save of a series master (recurrence_rule set). */
  series?: boolean
  /** Within its table, deletions go by this (the log's seq: a cascade logs children first). */
  rank?: number
  /** A save of a natural-key row already in the cloud that holds a key (8.1 step 2, #292). */
  keyMove?: boolean
  /** The atomic group it is sent in: batches and halvings never split it. */
  group?: string
}

interface PushOutcome {
  pushed: number
  hadConflicts: boolean
  paused?: PauseReason
  stop?: { code: string; retryAfterSeconds?: number; paused?: PauseReason; record?: string }
  /** A pull the push ran (after unknownItem) ended the cycle: paused, turned off or stopped. */
  ended?: Exclude<CycleResult, { kind: 'ok' }>
}

/** A row the upload does not save: held back (with its code) or waiting for one that is. */
interface NotUploaded {
  name: string
  table: string
  id: string
  code?: string
  /** Its record in the zone (Replace), which stays there. */
  zone?: RemoteRecord
}

/** What one run of the upload knows across its batches. */
interface UploadRun {
  /** Whether a record has a live sync_records entry, read once per run. */
  live: Map<string, boolean>
  /** Natural-key tables whose rows that hold a key wait (8.1 step 3); kept in the marker. */
  keysWait: Set<string>
  /** Replace: natural-key tables whose lacked records and movers this run has sent (11.2 step 3). */
  prepared: Set<string>
  /** Replace: batches of a natural-key table's movers still to send, before the rest of the table. */
  queue: UploadRow[][]
  /**
   * Rows the walk of their table skips: those the movers part of a Replace handled, and the events this run has sent
   * (one given an end meanwhile, by a split, comes up again among the series that end; the push sends that edit).
   */
  handled: Set<string>
  /** Replace: records whose deletion CloudKit refused for good, and their parents', left to the ordinary push (#290). */
  deferred: Set<string>
  /** Replace: tables whose records this run never deletes (albums and media, for a Replace started before phase 5). */
  keepTables: ReadonlySet<string>
  /** Replace: records of the zone this device lacks that stay: added or changed there since the Replace was chosen, and what they go with (#413). */
  kept: ReadonlySet<string>
  /** Replace: rows here that it does not save: iCloud has another device's later version, or merged the item, or an earlier run is done with it (#413). */
  settled: ReadonlySet<string>
  /** Replace: records this run found deleted since it fetched the zone; it saves them as new ones (#411). */
  broughtBack: Set<string>
  /** Replace: the rows iCloud lacks although this device has them, those of earlier runs included (sync.replaceLeft, #411). */
  left: Set<string>
  reruns: Reruns
  /** Replace: whether it decides about each record by what the zone was when it was chosen (sync.replaceZone, #413). */
  decides: boolean
  /** Replace: whether nothing was sent since it last looked at the zone (#436). */
  looked: boolean
}

/** A series that ends, as this device has it, with what a Replace compares, read when needed. */
interface EndingSeries {
  rule: string
  start: string
  /** The latest time it can have an occurrence (seriesEndBound); null when that cannot be read. */
  bound?: string | null
  /** Whether it can have occurrences after that end in the zone. */
  endsSooner?: boolean
}

/** A row the upload walks: its table, the row, its sort key, and the atomic group it must not be split from. */
interface UploadRow {
  table: string
  row: BackupRow
  key: string
  group?: string
  /** Replace: a mover in a key cycle too large for one batch; it waits for the ordinary push. */
  wait?: boolean
}

interface ForeignKeyRef {
  table: string
  from: string
  /** ON DELETE SET NULL (otherwise CASCADE). */
  setNull: boolean
}

class UploadTakenOver extends Error {}

/** A Replace went on after a long gap (iOS suspended the app): what it knows of the zone is old, and it starts another run (#413). */
class UploadSlept extends Error {}

/**
 * Another device changed the zone since a Replace or a merge read it: it reads what changed and starts another run, which
 * decides again what stays (#432, #436).
 */
class ZoneChanged extends Error {}
/** How often in a row a run does that without having saved or deleted anything in between; the scheduler's next run goes on. */
const REREADS_IN_A_ROW = 3
/** After this many in a row, the next deletion goes on what the run's own reading of the zone says, without another look. */
const REREADS_BEFORE_DELETION = 2
/** How often it does that at all, so that a run ends however much other devices write. */
const REREADS = 20

/** The zone as the runs of an upload that follow each other at once know it (#436): every record, up to a change token. */
interface ZoneView {
  records: Map<string, RemoteRecord>
  token: string
}

/** What such a run knows of the ones before it. */
interface Reruns {
  view: ZoneView | null
  /** How often it started over because the zone had changed. */
  count: number
  /** How often since something was last saved or deleted. */
  inARow: number
}

const META_NAME = 'meta'

/** Meta's fields from its record; throws on a record that is not one. */
export function readMeta(rec: RemoteRecord): MetaFields {
  const f = rec.fields
  return {
    proto: typeof f.proto === 'number' ? f.proto : 0,
    householdId: typeof f.householdId === 'string' ? f.householdId : '',
    ready: f.ready === 1 ? 1 : 0,
    uploader: typeof f.uploader === 'string' ? f.uploader : '',
    heartbeatAt: typeof f.heartbeatAt === 'string' ? f.heartbeatAt : '',
  }
}

/**
 * The sort key the upload walks a table in. events: single events and the series that do not end, then the series
 * that end, the latest start first, then the exceptions. A split's old series ends, and starts before its new one,
 * so the new one always comes first, whether or not it ends too: what became of it (sent, held back or waiting) is
 * known when the old series' turn comes (#346). A marker of an older build ('0' masters, '1' exceptions) resumes a
 * little earlier: some rows are sent again, none is left out.
 */
const uploadKey = (table: string) =>
  table === 'events'
    ? `(CASE WHEN recurrence_parent_id IS NOT NULL THEN '2' || id
             WHEN recurrence_rule LIKE '%UNTIL=%' OR recurrence_rule LIKE '%COUNT=%'
               THEN '1' || printf('%014d', 99999999999999 - CAST(replace(replace(replace(start_time, '-', ''), ':', ''), 'T', '') AS INTEGER)) || id
             ELSE '0' || id END)`
    : 'id'

export class SyncEngine {
  private readonly db: Driver
  private readonly transport: SyncTransport
  private readonly now: () => Date
  private readonly build: string
  private readonly osVersion: string
  private readonly codec: SyncCodec
  private extraValidate: ApplyEnv['extraValidate']
  private readonly emit: (table: string) => void
  private readonly emitAll: () => void
  private readonly batchSize: number
  private readonly pageSize: number
  private readonly maxGroup: number
  private readonly joinLock: { tryStart(): boolean; end(): void }
  private readonly onFold: (fold: Fold) => void
  private readonly onMasterChoice: (choice: MasterChoice) => void
  private deviceIdCache: string | null = null
  private readonly fkCache = new Map<string, readonly ForeignKeyRef[]>()
  private readonly files: FileSync | null
  /** When the last page of the zone's feed was asked for (ms): what this device knows of the zone is that old. */
  private fetchedAt = 0

  constructor(opts: SyncEngineOptions) {
    this.db = opts.db
    this.transport = opts.transport
    this.now = opts.now ?? (() => new Date())
    this.build = opts.build ?? 'unknown'
    this.osVersion = opts.osVersion ?? 'unknown'
    this.codec = opts.codec ?? DEFAULT_CODEC
    this.extraValidate = opts.extraValidate
    this.emit = opts.emit ?? busEmit
    this.emitAll = opts.emitAll ?? busEmitAll
    this.batchSize = opts.batchSize ?? BATCH_SIZE
    this.pageSize = opts.pageSize ?? PAGE_SIZE
    this.maxGroup = opts.maxGroup ?? MAX_GROUP
    this.joinLock = opts.joinLock ?? { tryStart: () => tryStartBackupJob('join'), end: () => endBackupJob('join') }
    this.onFold = opts.onFold ?? (() => undefined)
    this.onMasterChoice = opts.onMasterChoice ?? (() => undefined)
    this.files = opts.files
      ? new FileSync({
          db: this.db,
          transport: this.transport,
          store: opts.files,
          now: this.now,
          deviceId: () => this.deviceId(),
          emit: this.emit,
          batchSize: this.batchSize,
          perCycle: opts.filesPerCycle,
        })
      : null
  }

  /** Swap the stricter rule, as an app update would (tests). */
  setExtraValidate(fn: ApplyEnv['extraValidate']): void {
    this.extraValidate = fn
  }

  private async deviceId(): Promise<string> {
    if (this.deviceIdCache === null) {
      const id = await kvRead(this.db, KV_KEYS.deviceId)
      if (!id) throw new Error('kv device_id is missing')
      this.deviceIdCache = id
    }
    return this.deviceIdCache
  }

  private nowIso(): string {
    return this.now().toISOString()
  }

  private get recheckKey(): string {
    return `${this.build}|${this.osVersion}`
  }

  private async env(recheckInvalid: boolean): Promise<ApplyEnv> {
    return { deviceId: await this.deviceId(), codec: this.codec, now: this.now, extraValidate: this.extraValidate, recheckInvalid }
  }

  /** Read the epoch again before a transport call: stop when sync was turned off, erased or joined. */
  private async guard(ctx: Ctx): Promise<void> {
    if ((await currentEpoch(this.db)) !== ctx.epoch) throw new EpochChangedError()
  }

  private async maxSeq(d: Driver = this.db): Promise<number> {
    return (await d.get<{ s: number }>('SELECT coalesce(max(seq), 0) AS s FROM change_log'))!.s
  }

  // -------------------------------------------------------------------------
  // Entry points
  // -------------------------------------------------------------------------

  /** What the scheduler runs: the upload while its marker exists, otherwise a cycle (8.8). */
  async run(): Promise<CycleResult> {
    if ((await currentEpoch(this.db)) === null) return { kind: 'off' }
    if (await readUploadMarker(this.db)) return this.runUpload()
    return this.cycle()
  }

  /** One sync cycle: pull, push, and a second pull if the push had conflicts (8.8). */
  async cycle(): Promise<CycleResult> {
    const epoch = await currentEpoch(this.db)
    if (epoch === null) return { kind: 'off' }
    if (await readUploadMarker(this.db)) return this.runUpload()
    const zone = await readZone(this.db)
    if (!zone) return { kind: 'off' }
    const ctx: Ctx = { epoch, zone }
    try {
      // A device that synced before phase 5: the albums and media entries logged then are dropped before the first
      // pull, so none of them can delete or overwrite another device's photo (section 9).
      await this.db.tx(async (t) => {
        await assertEpoch(t, ctx.epoch)
        await startMediaBaseline(t)
      })
      const first = await this.pull(ctx)
      if (first.kind !== 'ok') return first
      // The one-time upload of albums and media (section 9): rows of theirs that never reached iCloud are logged for the push.
      await this.db.tx(async (t) => {
        await assertEpoch(t, ctx.epoch)
        await logUnsentMediaRows(t)
      })
      let push: PushOutcome
      try {
        push = await this.push(ctx)
      } catch (err) {
        // iCloud storage full for a whole request: pushes pause, pulls continue (8.9), and so do the downloads below.
        if (!(err instanceof SyncTransportError) || err.code !== 'quotaExceeded' || !this.files) throw err
        push = { pushed: 0, hadConflicts: false, stop: { code: err.code, retryAfterSeconds: err.retryAfterSeconds, paused: 'quota' } }
      }
      if (push.ended) return push.ended
      if (push.paused) return { kind: 'paused', reason: push.paused }
      let applied = first.applied
      if (push.hadConflicts) {
        const second = await this.pull(ctx)
        if (second.kind !== 'ok') return second
        applied += second.applied
      }
      // The files (section 9): downloads always; deletions and uploads only when the push went through. A file
      // step that fails for a moment (no network, no answer, iCloud busy) does not fail the cycle: the rows went, and
      // the next cycle tries the files again (#345 M2). The zone, the account or the permission going away is handled
      // as for any call of the cycle (8.9).
      let files: { stop?: { code: string; retryAfterSeconds?: number } } = {}
      if (this.files) {
        try {
          files = await this.files.run(ctx.zone, ctx.epoch, () => this.guard(ctx), { uploads: !push.stop })
        } catch (err) {
          if (!(err instanceof SyncTransportError) || !RETRYABLE_CODES.has(err.code)) throw err
        }
      }
      if (!push.stop && files.stop) push.stop = { ...files.stop, paused: 'quota' }
      if (push.stop) {
        // iCloud storage full: pushes pause, pulls continue (8.9).
        const paused =
          push.stop.paused ?? (push.stop.code === 'quotaExceeded' ? 'quota' : push.stop.code === 'permissionFailure' ? 'permission' : undefined)
        return await this.recordError(ctx, push.stop.code, push.stop.retryAfterSeconds, paused, push.stop.record)
      }
      await this.finishCycle(ctx)
      return { kind: 'ok', applied, pushed: push.pushed }
    } catch (err) {
      return this.handleError(ctx, err)
    }
  }

  private async finishCycle(ctx: Ctx): Promise<void> {
    const now = this.now()
    await this.db.tx(async (t) => {
      await assertEpoch(t, ctx.epoch)
      const status = await readStatus(t)
      let compactedAt = status.compactedAt ?? null
      if (!compactedAt || now.getTime() - Date.parse(compactedAt) >= 24 * 60 * 60 * 1000) {
        await compactTombstones(t, now)
        compactedAt = now.toISOString()
      }
      const counts = await this.counts(t)
      await writeStatus(t, { lastSuccessAt: now.toISOString(), lastError: null, paused: null, pausedRecord: null, retryAt: null, compactedAt, ...counts })
    })
  }

  /**
   * The status counts. A `parent_unknown` entry whose own last log entry is a deletion is
   * not counted as quarantined: it goes with a deleted parent and waits only for that
   * deletion to be sent (8.4, 8.6, #321), it is not a change waiting to be shown here.
   */
  private async counts(t: Driver): Promise<{ quarantined: number; heldBack: number; heldBackRecords: string[] }> {
    let q = (await t.get<{ n: number }>('SELECT count(*) AS n FROM sync_quarantine'))!.n
    const waiting = await t.all<{ table_name: string; row_id: string }>(`SELECT table_name, row_id FROM sync_quarantine WHERE reason = 'parent_unknown'`)
    if (waiting.length > 0) {
      // GROUP BY, not a correlated subquery: change_log has no (table_name, row_id) index.
      const deleting = new Set(
        (
          await t.all<{ table_name: string; row_id: string }>(
            `SELECT c.table_name, c.row_id FROM change_log c
               JOIN (SELECT max(seq) AS seq FROM change_log GROUP BY table_name, row_id) last ON last.seq = c.seq
              WHERE c.op = 'D'`
          )
        ).map((r) => recordName(r.table_name, r.row_id))
      )
      q -= waiting.filter((e) => deleting.has(recordName(e.table_name, e.row_id))).length
    }
    const hb = await readHeldBack(t)
    return { quarantined: q, heldBack: Object.keys(hb).length, heldBackRecords: heldBackRecords(hb) }
  }

  private async recordError(ctx: Ctx, code: string, retryAfterSeconds?: number, paused?: PauseReason, record?: string): Promise<CycleResult> {
    try {
      await this.db.tx(async (t) => {
        await assertEpoch(t, ctx.epoch)
        // At most an hour ahead (8.8): further ahead, the scheduler takes it for a clock moved back and ignores it.
        const wait = retryAfterSeconds ? Math.min(retryAfterSeconds * 1000, MAX_RETRY_WAIT_MS) : 0
        const retryAt = wait > 0 ? new Date(this.now().getTime() + wait).toISOString() : null
        const pause = paused ? { paused, pausedBuild: this.build, pausedRecord: record ?? null } : {}
        await writeStatus(t, { lastError: code, retryAt, ...pause, ...(await this.counts(t)) })
      })
    } catch (err) {
      if (!(err instanceof EpochChangedError)) throw err
      return { kind: 'stopped' }
    }
    if (paused) return { kind: 'paused', reason: paused }
    return retryAfterSeconds === undefined ? { kind: 'error', code } : { kind: 'error', code, retryAfterSeconds }
  }

  /** What a failed transport call means for this device (8.9). */
  private async handleError(ctx: Ctx, err: unknown): Promise<CycleResult> {
    if (err instanceof EpochChangedError) return { kind: 'stopped' }
    if (err instanceof UploadTakenOver) return this.turnOffWithNotice(ctx, 'upload_taken_over')
    // A second failed foreign_key_check is a bug: reported as a sync error, nothing half applied (8.2 step 5).
    if (err instanceof ForeignKeyCheckError) return this.recordError(ctx, 'brokenReference')
    if (!(err instanceof SyncTransportError)) throw err
    switch (err.code) {
      case 'zoneNotFound':
      case 'userDeletedZone':
        return this.turnOffWithNotice(ctx, 'zone_gone')
      case 'notAuthenticated':
      case 'accountChanged':
        return this.recordError(ctx, err.code, undefined, 'account_changed')
      case 'participantMayNeedVerification':
        return this.recordError(ctx, err.code, undefined, 'needs_verification')
      case 'permissionFailure':
        return this.recordError(ctx, err.code, undefined, 'permission')
      case 'quotaExceeded':
        return this.recordError(ctx, err.code, err.retryAfterSeconds, 'quota')
      default:
        return this.recordError(ctx, err.code, err.retryAfterSeconds)
    }
  }

  private async turnOffWithNotice(ctx: Ctx, notice: OffNotice): Promise<CycleResult> {
    // The epoch is checked inside turnOffSync's transaction: a join that commits first is never turned off.
    if (!(await turnOffSync(this.db, { notice, epoch: ctx.epoch }))) return { kind: 'stopped' }
    return { kind: 'turned_off', notice }
  }

  // -------------------------------------------------------------------------
  // Pull (8.2)
  // -------------------------------------------------------------------------

  private zoneMatches(z: ZoneRef, zone: ZoneRef): boolean {
    return z.zoneName === zone.zoneName && z.ownerName === zone.ownerName
  }

  /** Fetch the zone's change feed from `token` to the end, buffered (a child can come in an earlier page than its parent). */
  private async fetchAll(ctx: Ctx | null, zone: ZoneRef, token: string | null, check?: () => Promise<void>) {
    const buffer = new Map<string, RemoteRecord | null>()
    let next = token
    for (;;) {
      if (ctx) await this.guard(ctx)
      if (check) await check()
      this.fetchedAt = this.now().getTime()
      const page = await this.transport.fetchChanges(zone, next, this.pageSize)
      for (const r of page.records) buffer.set(r.name, r)
      for (const n of page.deleted) buffer.set(n, null)
      next = page.token
      if (!page.moreComing) break
    }
    const records: RemoteRecord[] = []
    const deletions: string[] = []
    const files: RemoteRecord[] = []
    const fileDeletions: string[] = []
    let meta: MetaFields | null = null
    let metaTag: string | null = null
    for (const [name, rec] of buffer) {
      if (rec === null) {
        if (name.startsWith('file:')) fileDeletions.push(name)
        else if (parseRecordName(name)) deletions.push(name)
        continue
      }
      if (rec.type === RECORD_TYPES.row) records.push(rec)
      else if (rec.type === RECORD_TYPES.meta) {
        meta = readMeta(rec)
        metaTag = rec.changeTag
      }
      // File records (phase 5) go to the file queue (./files.ts); cloudkit.share is ignored, never reported.
      else if (rec.type === RECORD_TYPES.file) files.push(rec)
    }
    return { records, deletions, meta, metaTag, files, fileDeletions, token: next as string }
  }

  private async pull(ctx: Ctx): Promise<{ kind: 'ok'; applied: number } | Exclude<CycleResult, { kind: 'ok' }>> {
    const tokens = await readTokens(this.db)
    await this.guard(ctx)
    const dbChanges = await this.transport.fetchDatabaseChanges(tokens.db)
    if ([...dbChanges.deleted, ...dbChanges.purged].some((z) => this.zoneMatches(z, ctx.zone))) {
      return this.turnOffWithNotice(ctx, 'zone_gone')
    }
    // No zone token yet (the first pull after the first upload): a fetch from
    // no token is the whole zone and reports no deletions, so it reconciles.
    // The same once on a device that synced before sync.overrideMasters (#405).
    if (tokens.zone === null || (await readOverrideMasters(this.db)) === null) return this.reconcile(ctx, dbChanges.token, tokens.afterUpload)
    let fetched: Awaited<ReturnType<SyncEngine['fetchAll']>>
    try {
      fetched = await this.fetchAll(ctx, ctx.zone, tokens.zone)
    } catch (err) {
      if (err instanceof SyncTransportError && err.code === 'changeTokenExpired') return this.reconcile(ctx, dbChanges.token, tokens.afterUpload)
      throw err
    }
    const res = await this.applyTx(
      ctx,
      { mode: 'pull', records: fetched.records, deletions: fetched.deletions, meta: fetched.meta, afterUpload: tokens.afterUpload },
      { zone: fetched.token, db: dbChanges.token, metaTag: fetched.metaTag },
      { records: fetched.files, deletions: fetched.fileDeletions }
    )
    if (res.paused) return { kind: 'paused', reason: res.paused }
    return { kind: 'ok', applied: res.applied }
  }

  /** Expired change token (8.4): fetch the whole zone and reconcile. */
  private async reconcile(ctx: Ctx, dbToken: string, afterUpload?: boolean): Promise<{ kind: 'ok'; applied: number } | Exclude<CycleResult, { kind: 'ok' }>> {
    const fetched = await this.fetchAll(ctx, ctx.zone, null)
    const zoneNames = new Set(fetched.records.map((r) => r.name))
    // A local row of a synced table that was in the cloud (a live sync_records
    // entry) and is not in the zone has been deleted elsewhere.
    const live = await this.db.all<{ table_name: string; row_id: string }>('SELECT table_name, row_id FROM sync_records WHERE deleted = 0')
    const deletions = live
      .map((r) => recordName(r.table_name, r.row_id))
      .filter((n) => !zoneNames.has(n) && isSyncTable(parseRecordName(n)!.table))
    // File records this device knew in iCloud that the zone no longer has were deleted meanwhile.
    const fileNames = new Set(fetched.files.map((r) => r.name))
    const fileDeletions = (await this.db.all<{ kind: string; name: string }>('SELECT kind, name FROM sync_files WHERE system_fields IS NOT NULL'))
      .map((e) => `file:${e.kind}:${e.name}`)
      .filter((n) => !fileNames.has(n))
    const res = await this.applyTx(
      ctx,
      { mode: 'reconcile', records: fetched.records, deletions, meta: fetched.meta, zoneNames, afterUpload },
      { zone: fetched.token, db: dbToken, metaTag: fetched.metaTag },
      { records: fetched.files, deletions: fileDeletions }
    )
    if (res.paused) return { kind: 'paused', reason: res.paused }
    return { kind: 'ok', applied: res.applied }
  }

  /**
   * applyBatch in an epoch-checked transaction, with where a fetch got to (the new
   * tokens, and the change tag of the Meta record in it) when it applied. A failed foreign_key_check rolls back and runs once more with the
   * offending records quarantined from the start (8.2 step 5).
   */
  private async applyTx(
    ctx: Ctx,
    input: ApplyInput,
    fetched?: { zone: string; db: string; metaTag: string | null },
    files?: { records: readonly RemoteRecord[]; deletions: readonly string[] }
  ): Promise<ApplyResult> {
    const recheck = (await kvRead(this.db, KV_KEYS.syncQuarantineChecked)) !== this.recheckKey
    const env = await this.env(recheck)
    const attempt = (forceQuarantine?: ReadonlySet<string>) =>
      this.db.tx(async (t) => {
        await assertEpoch(t, ctx.epoch)
        const r = await applyBatch(t, env, { ...input, forceQuarantine })
        if (r.paused) {
          await writeStatus(t, { paused: r.paused })
          // The tokens stay, so without this every cycle of the pause would read the whole zone again (#405).
          if (input.mode === 'reconcile') await noteOverrideMasters(t, this.overrideVersions(input.records), true)
          return r
        }
        if (files) await noteFileRecords(t, files.records, files.deletions)
        // A new build (or iOS) tries again the files it gave up on, as it rechecks the quarantine (8.6).
        if (recheck) await t.run('UPDATE sync_files SET attempts = 0 WHERE attempts > 0')
        const versions = this.overrideVersions(input.records)
        for (const name of input.deletions) if (parseRecordName(name)?.table === 'events') versions.set(name, null)
        await noteOverrideMasters(t, versions, input.mode === 'reconcile')
        if (fetched) {
          // Deletions that followed a parent's wait while a Replace runs, and until the whole zone is read after it
          // (#407). The same when the Replace stopped and the wait for it ended (#413): it may have brought back some
          // parents, whose other rows this device has already been told of once.
          const meta = input.meta ? { ready: input.meta.ready, tag: fetched.metaTag } : null
          const ended = await noteReplacing(t, meta, this.now().getTime(), input.mode === 'reconcile')
          const whole = ended && input.mode !== 'reconcile' && Object.keys((await readFollowedDeletions(t)).rows).length > 0
          await kvWriteJson(t, KV_KEYS.syncTokens, { zone: r.refetch || whole ? null : fetched.zone, db: fetched.db })
        }
        if (recheck) await kvWrite(t, KV_KEYS.syncQuarantineChecked, this.recheckKey)
        await writeStatus(t, { paused: null, ...(await this.counts(t)) })
        return r
      })
    let res: ApplyResult
    try {
      res = await attempt()
    } catch (err) {
      if (!(err instanceof ForeignKeyCheckError)) throw err
      res = await attempt(new Set(err.names))
    }
    for (const table of res.touched) this.emit(table)
    for (const f of res.folds) this.onFold(f)
    for (const c of res.masterChoices) this.onMasterChoice(c)
    return res
  }

  // -------------------------------------------------------------------------
  // Push (8.1)
  // -------------------------------------------------------------------------

  /** The foreign keys of a synced table to synced tables (PRAGMA foreign_key_list), cached. */
  private async foreignKeys(table: string, d: Driver = this.db): Promise<readonly ForeignKeyRef[]> {
    let fks = this.fkCache.get(table)
    if (!fks) {
      fks = (await d.all<{ table: string; from: string; on_delete: string }>(`PRAGMA foreign_key_list("${table}")`))
        .filter((fk) => isSyncTable(fk.table))
        .map((fk) => ({ table: fk.table, from: fk.from, setNull: fk.on_delete.toUpperCase() === 'SET NULL' }))
      this.fkCache.set(table, fks)
    }
    return fks
  }

  /**
   * The tables whose pending deletions wait (8.1 step 3): those a record in the
   * cloud whose save is not sent references through ON DELETE SET NULL, or an
   * override through its master when this device does not know which one its version
   * there names (`masterUnknown`; when it does, keptMasters), then those a row whose
   * deletion waits references, since that row stays in the cloud.
   */
  private async keptDeletionTables(notSentInCloud: ReadonlySet<string>, deleting: ReadonlySet<string>, masterUnknown: boolean): Promise<Set<string>> {
    const keep = new Set<string>()
    const from: string[] = []
    const add = (table: string) => {
      if (keep.has(table)) return
      keep.add(table)
      if (deleting.has(table)) from.push(table)
    }
    // CASCADE references are not followed, except an override's master: a series split
    // ("this and following") moves overrides to a new master and deletes the old one.
    // A master or a single event names no master, so only an override keeps the events deletions back.
    for (const table of notSentInCloud) {
      for (const fk of await this.foreignKeys(table)) if (fk.setNull || (masterUnknown && table === 'events' && fk.from === 'recurrence_parent_id')) add(fk.table)
    }
    while (from.length > 0) for (const fk of await this.foreignKeys(from.pop()!)) add(fk.table)
    return keep
  }

  /**
   * The events whose pending deletion waits (8.1 step 3, #405): the masters that the versions in the cloud of the
   * events records not sent (`notSent`) name, and the masters above those. Another device still has the override under
   * them, and the cascade of any of these deletions would take it: a master can be an override itself, since an
   * occurrence whose series stopped repeating can get a repeat rule of its own (updateEvent). A master holds no
   * natural key (events_meal_single), so no save waits for its deletion. '' is among them when a version on the way
   * cannot be read: the masters from there on are not known.
   */
  private keptMasters(notSent: Iterable<string>, masters: Readonly<Record<string, string>>): Set<string> {
    const kept = new Set<string>()
    // Ends for records that name each other too.
    for (const name of notSent) for (let m: string | undefined = masters[name]; m !== undefined && !kept.has(m); m = masters[m]) kept.add(m)
    return kept
  }

  /** The master that each of these events records names (sync.overrideMasters): '' when it cannot be read. */
  private overrideVersions(records: Iterable<RemoteRecord>): Map<string, string | null> {
    const out = new Map<string, string | null>()
    for (const rec of records) {
      if (parseRecordName(rec.name)?.table !== 'events') continue
      const row = this.zoneRow(rec)
      const master = row ? (row.recurrence_parent_id ?? null) : ''
      out.set(rec.name, master ? recordName('events', String(master)) : (master as '' | null))
    }
    return out
  }

  /** The record names `row` references through its foreign keys. */
  private async parentsOf(table: string, row: BackupRow): Promise<string[]> {
    const out: string[] = []
    for (const fk of await this.foreignKeys(table)) {
      const v = row[fk.from]
      if (v !== null && v !== undefined) out.push(recordName(fk.table, String(v)))
    }
    return out
  }

  /** The record names `row` references through ON DELETE CASCADE: the rows it goes with. */
  private async cascadeParents(table: string, row: Readonly<Record<string, unknown>>): Promise<string[]> {
    return (await this.foreignKeys(table)).flatMap((fk) => (fk.setNull || row[fk.from] === null || row[fk.from] === undefined ? [] : [recordName(fk.table, String(row[fk.from]))]))
  }

  /** The change tag of the record's live sync_records entry; undefined when it has none (or a tombstone). */
  private async liveTag(name: string): Promise<string | null | undefined> {
    const p = parseRecordName(name)
    if (!p) return undefined
    const r = await this.db.get<{ deleted: number; change_tag: string | null }>(
      'SELECT deleted, change_tag FROM sync_records WHERE table_name = ? AND row_id = ?',
      [p.table, p.rowId]
    )
    return r && r.deleted === 0 ? r.change_tag : undefined
  }

  /** Whether the quarantine holds a version of the record with another change tag than `tag`: a newer one, still in the cloud. */
  private async newerHeld(name: string, tag: string | null): Promise<boolean> {
    const q = await this.db.get<{ change_tag: string }>('SELECT change_tag FROM sync_quarantine WHERE record_name = ?', [name])
    return !!q && q.change_tag !== tag
  }

  /** Whether this device knows the record is in the cloud (a live sync_records entry). */
  private async isLive(name: string): Promise<boolean> {
    const p = parseRecordName(name)
    if (!p) return false
    const r = await this.db.get<{ deleted: number }>('SELECT deleted FROM sync_records WHERE table_name = ? AND row_id = ?', [p.table, p.rowId])
    return !!r && r.deleted === 0
  }

  /** Read whether each record has a live sync_records entry into `live`, a chunk of records per query. */
  private async readLive(names: Iterable<string>, live: Map<string, boolean>): Promise<void> {
    const want = [...new Set(names)].filter((n) => !live.has(n)).flatMap((n) => {
      const p = parseRecordName(n)
      live.set(n, false)
      return p ? [p] : []
    })
    for (let i = 0; i < want.length; i += 300) {
      const chunk = want.slice(i, i + 300)
      for (const r of await this.db.all<{ table_name: string; row_id: string }>(
        `SELECT table_name, row_id FROM sync_records WHERE deleted = 0 AND (table_name, row_id) IN (VALUES ${chunk.map(() => '(?, ?)').join(', ')})`,
        chunk.flatMap((p) => [p.table, p.rowId])
      )) {
        live.set(recordName(r.table_name, r.row_id), true)
      }
    }
  }

  /**
   * The pending deletions that wait for a Replace: the noted ones (sync.followedDeletions), and with one that may
   * stand for a person's delete, those of the parents it may have gone with, their parents included (#407). Sent
   * ahead of it, such a parent could come back, at once or after CloudKit refused it from the Replace, while the
   * row's deletion still goes. A delete logs a parent after its children; only the parents of rows held in
   * quarantine, which their run names, are logged before them.
   */
  private async withTheirParents(
    entries: readonly { table_name: string; row_id: string; seq: number; op: string }[],
    rows: Readonly<Record<string, string>>,
    runs: Readonly<Record<string, readonly string[]>>
  ): Promise<Set<string>> {
    const inRuns = new Set(Object.values(runs).flat())
    const wait = new Set<string>()
    /** The tables a row found so far can go with. */
    const above = new Set<string>()
    for (const e of [...entries].sort((a, b) => a.seq - b.seq)) {
      const name = recordName(e.table_name, e.row_id)
      if (e.op !== 'D' || !(name in rows || inRuns.has(name) || above.has(e.table_name))) continue
      wait.add(name)
      if (rows[name] === '') continue
      for (const queue = [e.table_name]; queue.length > 0; ) {
        for (const fk of await this.foreignKeys(queue.pop()!)) {
          if (fk.setNull || above.has(fk.table)) continue
          above.add(fk.table)
          queue.push(fk.table)
        }
      }
    }
    return wait
  }

  /**
   * Per noted deletion (sync.followedDeletions) that followed from the one of its parent, that parent's, when it is
   * pending too. They wait together (8.1 step 3): the parent can still come back (8.4), and would come back without the
   * row whose deletion went ahead. The version of a row that arrived after its parent was deleted here names the parent:
   * it is held in quarantine until the deletion is sent, and that deletion is logged after the parent's (the orphan rule,
   * 8.2 step 4.3). A cascade logs a row before the parent it went with, so there it is the next such deletion of a table
   * the row goes with. Not for a row that lost its own key, which went with no parent. An override and its master are of
   * one table, where the next one can be a sibling: sync.overrideMasters names the master.
   */
  private async wentWith(items: readonly PushItem[], followed: Readonly<Record<string, string>>, folds: Readonly<Record<string, string>>): Promise<Map<string, PushItem>> {
    const out = new Map<string, PushItem>()
    const next = new Map<string, PushItem>()
    const noted = items.filter((i) => i.op.kind === 'delete' && followed[i.name] !== undefined)
    const byName = new Map(noted.map((i) => [i.name, i]))
    for (const held of noted.length === 0 ? [] : await this.db.all<{ record_name: string; table_name: string; data: string }>('SELECT record_name, table_name, data FROM sync_quarantine')) {
      const item = byName.get(held.record_name)
      if (!item || folds[item.name] !== undefined) continue
      let row: unknown
      try {
        row = JSON.parse(held.data)
      } catch {
        continue
      }
      if (typeof row !== 'object' || row === null) continue
      for (const fk of await this.foreignKeys(item.table)) {
        const id = (row as Record<string, unknown>)[fk.from]
        const parent = fk.setNull || fk.table === item.table || typeof id !== 'string' ? undefined : byName.get(recordName(fk.table, id))
        if (parent) out.set(item.name, parent)
      }
    }
    for (const item of noted.sort((a, b) => b.seq - a.seq)) {
      if (folds[item.name] === undefined && !out.has(item.name)) {
        for (const fk of await this.foreignKeys(item.table)) {
          const parent = fk.setNull || fk.table === item.table ? undefined : next.get(fk.table)
          if (parent) out.set(item.name, parent)
        }
      }
      next.set(item.table, item)
    }
    return out
  }

  /**
   * Those of `names` that iCloud certainly never had: the entry of their insert is still in the log (it goes when a save
   * is acknowledged, or when the row arrives), no save of them may have got there without an answer (sync.inflight), and
   * no fetch had them.
   */
  private async neverSent(names: ReadonlySet<string>, high: number): Promise<string[]> {
    if (names.size === 0) return []
    const inserted = new Set(
      (await this.db.all<{ table_name: string; row_id: string }>(`SELECT DISTINCT table_name, row_id FROM change_log WHERE op = 'I' AND seq <= ?`, [high])).map((r) => recordName(r.table_name, r.row_id))
    )
    const inflight = await readInflight(this.db)
    const out: string[] = []
    for (const name of names) {
      const p = parseRecordName(name)
      if (!p || !inserted.has(name) || name in inflight) continue
      if (await this.db.get('SELECT 1 AS x FROM sync_records WHERE table_name = ? AND row_id = ?', [p.table, p.rowId])) continue
      if (await this.db.get('SELECT 1 AS x FROM sync_quarantine WHERE record_name = ?', [name])) continue
      out.push(name)
    }
    return out
  }

  /**
   * Collect the pending changes up to `high` as ordered batch items (8.1 steps 1
   * to 3). `ungrouped`: groups CloudKit refused as one request in this push; their
   * items go one by one, in order (#288, #292).
   */
  private async plan(ctx: Ctx, high: number, ungrouped: ReadonlySet<string> = new Set()): Promise<PushItem[]> {
    const deviceId = await this.deviceId()
    const tables = SYNC_TABLES
    // The last entry of each row up to `high`. GROUP BY, not a correlated
    // subquery: change_log has no (table_name, row_id) index, and the wall
    // iPad keeps albums and media entries in it until phase 5.
    const entries = await this.db.all<{ table_name: string; row_id: string; seq: number; op: 'I' | 'U' | 'D' }>(
      `SELECT c.table_name, c.row_id, c.seq, c.op FROM change_log c
         JOIN (SELECT max(seq) AS seq FROM change_log
                WHERE seq <= ? AND table_name IN (${tables.map(() => '?').join(', ')})
                GROUP BY table_name, row_id) last ON last.seq = c.seq`,
      [high, ...tables]
    )
    const heldBack = await readHeldBack(this.db)
    const detached = (await kvReadJson<Record<string, string>>(this.db, KV_KEYS.syncDetached)) ?? {}
    // Deletions this device derived are not sent while a Replace, which may bring back the parent the row went with
    // (8.4, #407) or take away the row it lost its key to (8.5, #411), is not done or not wholly read here. The record
    // stays in the cloud meanwhile, as it was.
    const notes = await readFollowedDeletions(this.db)
    const followed = notes.rows
    const replacing = Object.keys(followed).length > 0 && (await waitsForReplace(this.db))
    const keepFollowed = replacing || (Object.keys(followed).length > 0 && (await readTokens(this.db)).zone === null)
    const followedWait = keepFollowed ? await this.withTheirParents(entries, followed, notes.runs) : new Set<string>()
    // Except a row iCloud certainly never had: no Replace has it, and nobody else can merge or restore it (#413).
    for (const n of await this.neverSent(followedWait, high)) followedWait.delete(n)
    // A pantry item took the amount of the one that lost to it. While iCloud has that one, the merged save waits with its
    // deletion: another device would merge the two again, and count the amount twice.
    const mergedWait = new Set([...followedWait].flatMap((n) => (parseRecordName(n)?.table === 'pantry_items' && notes.folds[n] ? [notes.folds[n]] : [])))
    // Renamed since, it still has its old name in iCloud. A save that takes that name waits with it: another device would
    // merge the two, and the rename would be lost (#413).
    for (const n of [...followedWait].filter((x) => notes.keys[x] !== undefined && mergedWait.has(notes.folds[x]))) {
      const winner = await this.db.get<{ household_id: string; name_key: string }>('SELECT household_id, name_key FROM pantry_items WHERE id = ?', [parseRecordName(notes.folds[n])!.rowId])
      if (!winner || winner.name_key === notes.keys[n]) continue
      for (const r of await this.db.all<{ id: string }>('SELECT id FROM pantry_items WHERE household_id = ? AND name_key = ?', [winner.household_id, notes.keys[n]])) {
        mergedWait.add(recordName('pantry_items', r.id))
      }
    }
    /** Natural-key tables whose saves that hold a key wait because of a deletion in followedWait. */
    const followedKeys = new Set<string>()
    const lastEntry = new Map(entries.map((e) => [recordName(e.table_name, e.row_id), e]))
    // A deletion is never held back (8.1 step 3): an entry for one is tried again.
    const stale = new Set(
      Object.keys(heldBack).filter((name) => {
        const e = lastEntry.get(name)
        return e === undefined || e.seq > heldBack[name].seq || heldBack[name].build !== this.build || e.op === 'D'
      })
    )
    const items: PushItem[] = []
    const toHold: { item: PushItem; code: string }[] = []
    const localAcks: PushItem[] = []
    /** Records that are not in the cloud and are not sent (held back or waiting). */
    const notSent = new Set<string>()
    /** Tables with a record in the cloud whose save is not sent (held back or waiting). */
    const notSentInCloud = new Set<string>()
    /** Natural-key tables whose saves that hold a key all wait. */
    const keysWait = new Set<string>()
    /** A series master in the cloud whose save is not sent (held back or waiting): some saves of overrides wait (#288). */
    let masterHeld = false
    /** The events records in the cloud whose save is not sent, and the masters the versions there name (#405). */
    const eventsNotSent = new Set<string>()
    const masters = await readOverrideMasters(this.db)
    /** An override among them whose version there may name any master deleted here. */
    let masterUnknown = false
    const hold = (name: string, table: string, live: boolean, master = false, override = false) => {
      if (!live) notSent.add(name)
      else {
        notSentInCloud.add(table)
        // A series master or an override never holds an events key (a meal's event never recurs, CHECK events_meal_single).
        if (NATURAL_KEY_TABLES.has(table) && !(table === 'events' && (master || override))) keysWait.add(table)
        if (master) masterHeld = true
        if (table === 'events') eventsNotSent.add(name)
        // No entry should mean that the version there names no master. But an override names one, so a missing entry is
        // more likely a gap in sync.overrideMasters, and a deletion sent by mistake cannot be undone, while one that
        // waits goes later: it counts as not known. (Above it, no entry is the normal end: a master names none.)
        if (override && (!masters?.[name] || this.keptMasters([name], masters).has(''))) masterUnknown = true
      }
    }
    /** Whether an events row is, or was, an override: a master named, kept aside (#289), or an original start. */
    const isOverride = (name: string, ev: Readonly<Record<string, unknown>>) =>
      (ev.recurrence_parent_id !== null && ev.recurrence_parent_id !== undefined) || (ev.original_start !== null && ev.original_start !== undefined) || !!detached[name]
    /** Every pending save of this push, sent, held back or waiting. */
    const pendingSaves = new Set<string>()
    /**
     * events: the pending saves of series masters (whether in the cloud, whether the series ends, its rule and
     * where it starts), and of overrides.
     */
    const masterSaves = new Map<string, { live: boolean; ends: boolean; rule: string; start: string }>()
    const overrideSaves: { live: boolean; master: string }[] = []
    const noteSave = (name: string, table: string, live: boolean, ev: Readonly<Record<string, unknown>> | null) => {
      pendingSaves.add(name)
      if (table !== 'events' || !ev) return
      if (ev.recurrence_rule !== null && ev.recurrence_rule !== undefined) {
        const rule = String(ev.recurrence_rule)
        masterSaves.set(name, { live, ends: seriesEnds(rule), rule, start: String(ev.start_time) })
      }
      if (ev.recurrence_parent_id !== null && ev.recurrence_parent_id !== undefined) overrideSaves.push({ live, master: recordName('events', String(ev.recurrence_parent_id)) })
    }
    const saves = new Map<string, { parents: string[]; live: boolean; holdsKey: boolean; override: boolean }>()
    for (const e of entries) {
      const name = recordName(e.table_name, e.row_id)
      if (e.op === 'D' && followedWait.has(name)) {
        // Perhaps, or for a parent certainly, a person's own deletion of the row, whose natural key a row added since
        // may take: that save waits too, since a table's deletions go ahead of it (8.1 step 2). A row that certainly
        // followed held a key of the parent it went with, which nothing else takes while that parent is gone.
        if (followed[name] !== '' && NATURAL_KEY_TABLES.has(e.table_name)) followedKeys.add(e.table_name)
        // A row that lost a key may have another in the cloud, or the row it lost to may have left that key since: a
        // save that takes it waits for the next pull, which reads the whole zone and decides this deletion. Not for a
        // Replace, which can take a day or stop for good: it writes or deletes the row itself, and every device decides
        // again then.
        if (!replacing && notes.folds[name] !== undefined) followedKeys.add(e.table_name)
        continue
      }
      const known = await this.db.get<{ system_fields: string | null; stamp: string; deleted: number }>(
        'SELECT system_fields, stamp, deleted FROM sync_records WHERE table_name = ? AND row_id = ?',
        [e.table_name, e.row_id]
      )
      const live = !!known && known.deleted === 0
      if (heldBack[name] && !stale.has(name)) {
        const ev =
          e.table_name === 'events'
            ? ((await this.db.get<{ recurrence_rule: string | null; recurrence_parent_id: string | null; original_start: string | null; start_time: string }>(
                'SELECT recurrence_rule, recurrence_parent_id, original_start, start_time FROM events WHERE id = ?',
                [e.row_id]
              )) ?? null)
            : null
        noteSave(name, e.table_name, live, ev)
        hold(name, e.table_name, live, !!ev && ev.recurrence_rule !== null, !!ev && isOverride(name, ev))
        continue
      }
      let row = e.op === 'D' ? null : await this.db.get<BackupRow>(`SELECT * FROM "${e.table_name}" WHERE id = ?`, [e.row_id])
      if (!row) {
        const item: PushItem = { name, table: e.table_name, id: e.row_id, seq: e.seq, op: { kind: 'delete', name }, stamp: '', child: false, rank: e.seq }
        // A record with an invalid name never reached the cloud: nothing to delete there.
        if (!isValidRecordName(name)) localAcks.push(item)
        else items.push(item)
        continue
      }
      // An override held here without its master (8.2 step 5, #289): its version in the
      // cloud names that master, which this push keeps.
      if (e.table_name === 'events' && row.recurrence_parent_id === null && detached[name]) row = { ...row, recurrence_parent_id: detached[name] }
      const stamp = nextStamp(row.updated_at, known?.stamp, deviceId)
      const fields = encodeRow(e.table_name, row, stamp, this.codec)
      const nk = NATURAL_KEYS.find((k) => k.table === e.table_name)
      const saved = row
      const holdsKey = !!nk && nk.columns.every((c) => saved[c] !== null && saved[c] !== undefined)
      const item: PushItem = {
        name,
        table: e.table_name,
        id: e.row_id,
        seq: e.seq,
        op: { kind: 'save', name, fields, systemFields: known && known.deleted === 0 ? known.system_fields || null : null },
        stamp,
        child: e.table_name === 'events' && row.recurrence_parent_id !== null,
        master: e.table_name === 'events' && row.recurrence_parent_id !== null ? recordName('events', String(row.recurrence_parent_id)) : null,
        ...(e.table_name === 'events' && row.recurrence_rule !== null ? { series: true } : {}),
        ...(holdsKey && live ? { keyMove: true } : {}),
      }
      noteSave(name, e.table_name, live, e.table_name === 'events' ? row : null)
      const override = e.table_name === 'events' && isOverride(name, row)
      const reason = holdBackReason(name, fields)
      if (reason) {
        toHold.push({ item, code: reason })
        hold(name, e.table_name, live, e.table_name === 'events' && row.recurrence_rule !== null, override)
      } else {
        items.push(item)
        saves.set(name, { parents: await this.parentsOf(e.table_name, row), live, holdsKey, override })
      }
    }

    // What waits with a held-back save (8.1 step 3), to a fixpoint. Waiting saves keep
    // their log entries and go once what they wait for goes; they are not listed in
    // sync.heldBack.
    //  - A save that references a record not in the cloud and not sent (its parent
    //    held back, or itself waiting): in push order parents come first.
    //  - Every save that holds a natural key in the table of a record in the cloud
    //    whose save is not sent: that record's version there may still hold the key
    //    the save takes. The same while a deletion of the table or of its cascade
    //    family waits, since those deletions go ahead of the table's saves (step 2).
    //  - The deletions of the tables a record in the cloud whose save is not sent
    //    references through ON DELETE SET NULL: its version there may still name the
    //    row deleted here (the held-back change is that update, or a move). The push
    //    cannot tell which row (the log keeps no row data), so the whole table waits,
    //    and so do the deletions of the tables those rows reference.
    //  - The deletion of the master that the version in the cloud of an override whose
    //    save is not sent names (a split deleted it here, #405), and those of the
    //    master's other overrides while its own change waits (deletionWaits). No
    //    other events deletion, and no save, waits for that override.
    //  - The deletion of a row that only followed from its parent's, while that one
    //    waits for any of these reasons (wentWith).
    //  - While a series master in the cloud is held back or waits, the saves of the
    //    overrides whose master is not in the cloud or has a pending save here: the
    //    held-back change may be the end of the series (UNTIL or COUNT) that a split
    //    moved them off, which other devices need to tell the move from a concurrent
    //    edit (8.3, a move survives). A split's new master is one of those until the old
    //    series' end has gone: masters in the cloud go first (orderForPush), so the new one
    //    never lands ahead of it, and waits with its moves while it is held back (below).
    //    The overrides of a master in the cloud with nothing pending go (#288, R2-1).
    //  - Meanwhile a split waits whole: a new master that an override in the cloud moves
    //    to, and every pending save of a series in the cloud that ends (the old master a
    //    split keeps ends before the cut). Sent ahead, the new master would be in the cloud
    //    in the next push, and its moves would no longer look like moves.
    //  - While a series master that is not in the cloud is held back or waits, every pending
    //    save of a series that ends before it starts waits too (#317): that master may be the
    //    new one of a split that keeps the old series, whether or not the split moved an
    //    override (the push cannot tell a split that moves nothing from an unrelated new
    //    series). A split ends the old series before its cut, and the cut is not after the new
    //    series' start (lib/event-series.ts), so a series that may still have an occurrence at
    //    or after that start is not one it ends, and goes; a series whose end cannot be read
    //    waits. Sent alone, the old series' end would take the occurrences after the cut off
    //    other devices until the new master goes. The old series need not be in the cloud: the
    //    new master of an earlier split that deleted a series in the cloud, split again here,
    //    still ends at the cut.
    //    That holds at split time only: an edit of the new series that moves it earlier, or of
    //    the old one that moves its end later, can put the old series' end after the new start.
    //    So each such wait is remembered (kv sync.seriesWaits, #342), and the series keeps
    //    waiting for that master whenever it is held back or waits, whatever the two series'
    //    times are then, until the master is in the cloud or no longer a pending series save.
    //    The bound is read only while some new master is held back or waits: a COUNT rule can
    //    take seconds to expand (#342).
    const masterLive = new Map<string, boolean>()
    await this.readLive(overrideSaves.map((o) => o.master), masterLive)
    /** New masters (not in the cloud, their save pending here) that a pending override in the cloud moves to: a split's. */
    const moved = new Set(overrideSaves.filter((o) => o.live && !masterLive.get(o.master) && pendingSaves.has(o.master)).map((o) => o.master))
    /** Whether `name` is a pending save of a series master not in the cloud. */
    const newMaster = (name: string) => masterSaves.get(name)?.live === false
    /** The series masters not in the cloud, held back or waiting, in this plan. */
    const newMastersHeld = () => [...masterSaves].filter(([name, s]) => !s.live && notSent.has(name))
    const bounds = new Map<string, string | null>()
    /** The latest time the series can have an occurrence (seriesEndBound), read once per plan. */
    const boundOf = (name: string, s: { rule: string; start: string }) => {
      if (!bounds.has(name)) bounds.set(name, seriesEndBound(s.rule, s.start))
      return bounds.get(name) ?? null
    }
    const storedWaits = await kvRead(this.db, KV_KEYS.syncSeriesWaits)
    const parsedWaits: unknown = (() => {
      try {
        return storedWaits === null ? {} : JSON.parse(storedWaits)
      } catch {
        return undefined
      }
    })()
    /** A stored value that is not { series: [masters] } is dropped and written again (#342 review, N4). */
    const validWaits =
      typeof parsedWaits === 'object' &&
      parsedWaits !== null &&
      !Array.isArray(parsedWaits) &&
      Object.values(parsedWaits).every((v) => Array.isArray(v) && v.every((n) => typeof n === 'string'))
    /** The waits remembered in earlier plans (kv sync.seriesWaits), series to new masters. */
    const rememberedWaits: Record<string, string[]> = validWaits ? { ...(parsedWaits as Record<string, string[]>) } : {}
    /** Waits found by the bound in this plan, series to new masters. */
    const foundWaits = new Map<string, Set<string>>()
    /** Whether a series that ends waits for a new master held back or waiting (#317, #342). */
    const waitsForNewMaster = (name: string, m: { rule: string; start: string }): boolean => {
      if ((rememberedWaits[name] ?? []).some((n) => newMaster(n) && notSent.has(n))) return true
      const held = newMastersHeld()
      if (held.length === 0) return false
      const bound = boundOf(name, m)
      const after = held.filter(([, s]) => bound === null || s.start > bound)
      if (after.length === 0) return false
      // A series whose end cannot be read waits for any of them; only a compared end is remembered.
      if (bound !== null) for (const [n] of after) foundWaits.set(name, (foundWaits.get(name) ?? new Set()).add(n))
      return true
    }
    const waitsForMaster = (item: PushItem): boolean => {
      if (item.table !== 'events') return false
      const m = masterSaves.get(item.name)
      if (!item.master && m?.ends && waitsForNewMaster(item.name, m)) return true
      if (!masterHeld) return false
      if (item.master) return pendingSaves.has(item.master) || !masterLive.get(item.master)
      return !!m && moved.size > 0 && (moved.has(item.name) || (m.live && m.ends))
    }
    let moves: readonly PushItem[] = []
    const ordered = orderForPush(items, (run) => (moves = run), moved.size > 0)
    const deleting = new Set(ordered.filter((i) => i.op.kind === 'delete').map((i) => i.table))
    const waiting = new Set<string>()
    let keep = new Set<string>()
    let keptMasters = new Set<string>()
    const wentWith = await this.wentWith(ordered, followed, notes.folds)
    const deletionWaits = (item: PushItem): boolean => {
      if (item.op.kind !== 'delete') return false
      if (keep.has(item.table) || keptMasters.has(item.name)) return true
      const parent = wentWith.get(item.name)
      if (parent && deletionWaits(parent)) return true
      // An edited occurrence that was deleted, or that a split dropped: while the series' own change (that day's
      // exception, or its end) or its deletion waits, other devices would show the day unedited.
      const seen = new Set<string>()
      for (let m = masters?.[item.name]; m && !seen.has(m); m = masters?.[m]) {
        if (eventsNotSent.has(m)) return true
        if (lastEntry.get(m)?.op !== 'D') return false
        if (keptMasters.has(m)) return true
        seen.add(m)
      }
      return false
    }
    const keptDeletions = () => ordered.filter(deletionWaits).length
    /** What waits for a held-back change, counted before what waits because of followedWait is added (the status names them apart, #413). */
    const forHeldBack = { saves: 0, deletions: 0 }
    for (let changed = true, withFollowed = false; changed || !withFollowed; ) {
      if (!changed) {
        forHeldBack.saves = waiting.size
        forHeldBack.deletions = keptDeletions()
        withFollowed = true
        for (const table of followedKeys) keysWait.add(table)
      }
      changed = false
      for (const item of ordered) {
        const save = saves.get(item.name)
        if (item.op.kind !== 'save' || !save || waiting.has(item.name)) continue
        const merged = withFollowed && mergedWait.has(item.name)
        if (!merged && !(save.holdsKey && keysWait.has(item.table)) && !save.parents.some((p) => notSent.has(p)) && !waitsForMaster(item)) continue
        waiting.add(item.name)
        changed = true
        // The other pantry items go: a Replace can stop for good (see the deletion this one waits for, above).
        if (merged) continue
        // A waiting master counts as held back (8.1 step 3: a row that waits counts the same way).
        hold(item.name, item.table, save.live, masterSaves.has(item.name), save.override)
      }
      keep = await this.keptDeletionTables(notSentInCloud, deleting, masterUnknown)
      keptMasters = this.keptMasters(eventsNotSent, masters ?? {})
      for (const nk of NATURAL_KEY_TABLES) {
        if (keysWait.has(nk) || ![nk, ...(CASCADE_CHILDREN[nk] ?? [])].some((t) => keep.has(t) && deleting.has(t))) continue
        keysWait.add(nk)
        changed = true
      }
    }
    const out = ordered.filter((item) => !waiting.has(item.name) && !deletionWaits(item))
    // A series split's moves and the old master's deletion or end (8.1 step 2, #288): the
    // pending override saves, every pending series master save and the deletions sent with
    // them go as one atomic group when they fit in one request, so no device receives a move
    // without the deletion, or the end, of the master it left (or those without the move).
    // The group forms whenever an events deletion goes with the moves or a split is pending
    // (#314): a split that keeps the old series sends no deletion, and without the group the
    // old series' end could land in one batch or half while another series' save, refused
    // for good in a later one, holds back the new master (the wait rule above). Residual:
    // more than maxGroup of them, or refused as one request (limitExceeded for each, which
    // the push does not count as a failure), they go one by one in this order, and that case
    // remains (8.1 step 2).
    const inMoves = new Set(moves)
    const at = out.flatMap((item, i) => (inMoves.has(item) ? [i] : []))
    if (
      !ungrouped.has('moves') &&
      at.length >= 2 &&
      at.length <= this.maxGroup &&
      at[at.length - 1] - at[0] === at.length - 1 &&
      at.some((i) => out[i].op.kind === 'save') &&
      (moved.size > 0 || at.some((i) => out[i].op.kind === 'delete'))
    ) {
      for (const i of at) out[i] = { ...out[i], group: 'moves', op: { ...out[i].op, group: 'moves' } }
    }
    // A dinner that lost its day can come back before its deletion is sent, and brings its event and the people on it
    // back only while they are in iCloud (#425). So the noted deletions of that family go in one request, with those
    // between them: the pull before a later request would bring back the dinner alone.
    const family = new Set(['meals', ...CASCADE_CHILDREN.meals])
    const noted = out.flatMap((item, i) => (item.op.kind === 'delete' && item.name in followed && family.has(item.table) ? [i] : []))
    const [first, end] = [noted[0] ?? 0, (noted[noted.length - 1] ?? 0) + 1]
    if (!ungrouped.has('followed') && noted.length >= 2 && end - first <= this.maxGroup && out.slice(first, end).every((item) => item.op.kind === 'delete' && item.group === undefined)) {
      for (let i = first; i < end; i++) out[i] = { ...out[i], group: 'followed', op: { ...out[i].op, group: 'followed' } }
    }
    // Swaps and chains of natural keys (8.1 step 2, #292): the log keeps no row data, so the
    // push cannot tell which save of a row already in the cloud frees the key another takes.
    // A natural-key table's saves of such rows that hold a key go in one atomic group, which
    // no batch boundary or halving splits, when they fit in one request.
    for (const nk of NATURAL_KEY_TABLES) {
      if (ungrouped.has(`keys:${nk}`)) continue
      const at = out.flatMap((item, i) => (item.table === nk && item.keyMove ? [i] : []))
      if (at.length < 2 || at.length > this.maxGroup || at[at.length - 1] - at[0] !== at.length - 1) continue
      for (const i of at) out[i] = { ...out[i], group: `keys:${nk}`, op: { ...out[i].op, group: `keys:${nk}` } }
    }
    // A series that is held back itself, or waits for another reason (a parent not sent, a key), never
    // reaches the comparison above, but its end may still be a split's at a new master held back now.
    // Its wait is remembered all the same, so that it keeps waiting for that master once it could go
    // (#342 review, B1).
    const heldNew = newMastersHeld()
    if (heldNew.length > 0) {
      const heldNames = new Set([...Object.keys(heldBack).filter((n) => !stale.has(n)), ...toHold.map((h) => h.item.name)])
      for (const [name, m] of masterSaves) {
        if (!m.ends || !(waiting.has(name) || heldNames.has(name))) continue
        const bound = boundOf(name, m)
        if (bound === null) continue
        for (const [n, s] of heldNew) if (n !== name && s.start > bound) foundWaits.set(name, (foundWaits.get(name) ?? new Set()).add(n))
      }
    }
    const savesWaiting = forHeldBack.saves
    const deletionsWaiting = forHeldBack.deletions
    // Not once the Replace is done, or no longer waited for: then they go with the next sync, after a whole fetch.
    const replaceWaiting = replacing ? followedWait.size + (waiting.size - savesWaiting) + (keptDeletions() - deletionsWaiting) : 0
    // The waits to remember (#342): those found now and those remembered, while the series has a
    // pending save and the new master is still a pending series save not in the cloud.
    const nextWaits: Record<string, string[]> = {}
    for (const name of new Set([...Object.keys(rememberedWaits), ...foundWaits.keys()])) {
      if (!masterSaves.has(name)) continue
      const masters = [...new Set([...(rememberedWaits[name] ?? []), ...(foundWaits.get(name) ?? [])])].filter(newMaster).sort()
      if (masters.length > 0) nextWaits[name] = masters
    }
    const canonical = (w: Record<string, string[]>) => JSON.stringify(Object.keys(w).sort().map((k) => [k, [...w[k]].sort()]))
    const waitsChanged = !validWaits || canonical(nextWaits) !== canonical(rememberedWaits)

    // New rows that wait for a held-back row: they give their place to a row in iCloud (8.5, #422). Not while the
    // derived deletions wait: then saves wait for those too, and go with them.
    const waitingRows = keepFollowed ? [] : [...waiting].filter((n) => notSent.has(n) && PLACE_TABLES.has(parseRecordName(n)!.table)).sort()
    const waitingRowsChanged = JSON.stringify(waitingRows) !== ((await kvRead(this.db, KV_KEYS.syncWaitingRows)) ?? '[]')

    const status = await readStatus(this.db)
    const inflight = await readInflight(this.db)
    const pendingNames = new Set(lastEntry.keys())
    const staleInflight = Object.keys(inflight).filter((name) => !pendingNames.has(name))
    const refused = await kvReadJson<RefusedDeletion>(this.db, KV_KEYS.syncRefusedDeletion)
    const refusedGone = refused !== null && lastEntry.get(refused.name)?.op !== 'D'
    if (
      stale.size > 0 ||
      toHold.length > 0 ||
      localAcks.length > 0 ||
      staleInflight.length > 0 ||
      refusedGone ||
      waitsChanged ||
      waitingRowsChanged ||
      (status.deletionsWaiting ?? 0) !== deletionsWaiting ||
      (status.savesWaiting ?? 0) !== savesWaiting ||
      (status.replaceWaiting ?? 0) !== replaceWaiting
    ) {
      await this.db.tx(async (t) => {
        await assertEpoch(t, ctx.epoch)
        const hb = await readHeldBack(t)
        for (const name of stale) delete hb[name]
        for (const { item, code } of toHold) hb[item.name] = { seq: item.seq, code, build: this.build }
        await kvWriteJson(t, KV_KEYS.syncHeldBack, hb)
        await this.ackDeletes(t, localAcks, high)
        if (staleInflight.length > 0) await clearInflight(t, staleInflight)
        if (refusedGone) await kvDelete(t, KV_KEYS.syncRefusedDeletion)
        if (waitsChanged) {
          if (Object.keys(nextWaits).length > 0) await kvWriteJson(t, KV_KEYS.syncSeriesWaits, nextWaits)
          else await kvDelete(t, KV_KEYS.syncSeriesWaits)
        }
        if (waitingRowsChanged) {
          if (waitingRows.length > 0) await kvWriteJson(t, KV_KEYS.syncWaitingRows, waitingRows)
          else await kvDelete(t, KV_KEYS.syncWaitingRows)
        }
        await writeStatus(t, { ...(await this.counts(t)), savesWaiting, deletionsWaiting, replaceWaiting })
      })
    }
    return groupAlbumCovers(out, ungrouped)
  }

  /** Acknowledge deletions: their log entries up to `high` go, each keeps a tombstone. */
  private async ackDeletes(t: Driver, items: readonly PushItem[], high: number): Promise<void> {
    if (items.length === 0) return
    const now = this.nowIso()
    const stamp = makeStamp(now, await this.deviceId())
    await deleteLogEntries(t, items, { upTo: high })
    for (const item of items) {
      await t.run(
        `INSERT INTO sync_records (table_name, row_id, change_tag, system_fields, stamp, deleted, deleted_at)
         VALUES (?, ?, NULL, NULL, ?, 1, ?)
         ON CONFLICT (table_name, row_id) DO UPDATE SET change_tag = NULL, system_fields = NULL, deleted = 1, deleted_at = excluded.deleted_at`,
        [item.table, item.id, stamp, now]
      )
      await t.run('DELETE FROM sync_quarantine WHERE record_name = ?', [item.name])
    }
  }

  /** Acknowledge what a batch saved and deleted, in one epoch-checked transaction (8.1 step 4). */
  private async ack(ctx: Ctx, items: readonly PushItem[], high: number, saved: ModifyResult['saved'], deleted: readonly string[]): Promise<void> {
    if (saved.length === 0 && deleted.length === 0) return
    const byName = new Map(items.map((i) => [i.name, i]))
    await this.db.tx(async (t) => {
      await assertEpoch(t, ctx.epoch)
      const hb = await readHeldBack(t)
      let hbChanged = false
      // Read with the log as it was: the deletions acknowledged here leave it below.
      const notes = await readFollowedDeletions(t)
      const settled = await settleDecidedByPerson(
        notes,
        (winner) => deleted.includes(winner),
        () => t.all<LogEntry>('SELECT table_name, row_id, op FROM change_log ORDER BY seq'),
        async (table, on) => (await this.foreignKeys(table, t)).filter((fk) => fk.setNull === (on === 'setNull')).map((fk) => fk.table)
      )
      if (settled) await writeFollowedDeletions(t, notes)
      await deleteLogEntries(
        t,
        saved.flatMap((s) => byName.get(s.name) ?? []),
        { upTo: high }
      )
      for (const s of saved) {
        const item = byName.get(s.name)
        if (!item) continue
        await t.run(
          `INSERT INTO sync_records (table_name, row_id, change_tag, system_fields, stamp, deleted, deleted_at)
           VALUES (?, ?, ?, ?, ?, 0, NULL)
           ON CONFLICT (table_name, row_id) DO UPDATE SET change_tag = excluded.change_tag,
             system_fields = excluded.system_fields, stamp = excluded.stamp, deleted = 0, deleted_at = NULL`,
          [item.table, item.id, s.changeTag, s.systemFields, item.stamp]
        )
        await t.run('DELETE FROM sync_quarantine WHERE record_name = ?', [item.name])
        if (hb[item.name]) {
          delete hb[item.name]
          hbChanged = true
        }
      }
      const deletedItems = deleted.flatMap((name) => byName.get(name) ?? [])
      await this.ackDeletes(t, deletedItems, high)
      // Before the next pull too: a person may split the series again while this push runs, and the rest is planned again.
      await noteOverrideMasters(t, new Map(saved.flatMap((s) => (byName.get(s.name)?.table === 'events' ? [[s.name, byName.get(s.name)?.master ?? null] as const] : []))))
      await noteSeriesBase(t, this.savedSeries(saved.flatMap((s) => byName.get(s.name) ?? []).flatMap((i) => (i.table === 'events' && i.op.kind === 'save' ? [{ id: i.id, fields: i.op.fields }] : []))))
      for (const item of deletedItems) {
        if (hb[item.name]) {
          delete hb[item.name]
          hbChanged = true
        }
      }
      if (hbChanged) await kvWriteJson(t, KV_KEYS.syncHeldBack, hb)
      await clearInflight(t, saved.map((x) => x.name))
      // In iCloud now: a deletion of it that arrives from here on means what it says (8.4, #411).
      const left = await readReplaceLeft(t)
      if (saved.filter((x) => left.delete(x.name)).length > 0) await writeReplaceLeft(t, left)
      const refused = await kvReadJson<RefusedDeletion>(t, KV_KEYS.syncRefusedDeletion)
      if (refused && deleted.includes(refused.name)) await kvDelete(t, KV_KEYS.syncRefusedDeletion)
    })
  }

  /** The series among events rows that were just saved, as they were sent (sync.seriesBase, 8.11 rule 1). */
  private savedSeries(rows: readonly { id: string; fields: { data?: unknown } }[]): Map<string, SeriesVersion | null> {
    return new Map(rows.map((r) => [r.id, seriesVersion(JSON.parse(String(r.fields.data)) as Record<string, unknown>)]))
  }

  /** Before a batch is sent: the stamps of its saves, so rule 4 of 8.3 knows them if the acknowledgement is lost. */
  private async noteInflight(ctx: Ctx, sends: readonly { name: string; stamp: string }[]): Promise<void> {
    if (sends.length === 0) return
    await this.db.tx(async (t) => {
      await assertEpoch(t, ctx.epoch)
      await addInflight(t, sends)
    })
  }

  /**
   * A deletion CloudKit refused for good, again: count the cycle (only a cycle
   * that sent it gets here). True when the device should pause on it (refused
   * on REFUSED_DELETION_CYCLES cycles, or again after an app update).
   */
  private async noteRefusedDeletion(ctx: Ctx, f: { name: string; code: string }): Promise<boolean> {
    return this.db.tx(async (t) => {
      await assertEpoch(t, ctx.epoch)
      const prev = await kvReadJson<RefusedDeletion>(t, KV_KEYS.syncRefusedDeletion)
      const next: RefusedDeletion =
        prev && prev.name === f.name ? { ...prev, code: f.code, cycles: prev.cycles + 1 } : { name: f.name, code: f.code, cycles: 1, build: this.build }
      await kvWriteJson(t, KV_KEYS.syncRefusedDeletion, next)
      return next.cycles >= REFUSED_DELETION_CYCLES || next.build !== this.build
    })
  }

  private async push(ctx: Ctx): Promise<PushOutcome> {
    await this.deleteQuarantinedChildren(ctx)
    let high = await this.maxSeq()
    let pushed = 0
    let hadConflicts = false
    let failuresInRow = 0
    const ungrouped = new Set<string>()
    // Planned once; planned again from the log only after a failed batch was handled,
    // so a deletion's local cascade never pushes rows it removed (8.1 step 3).
    let items = await this.plan(ctx, high, ungrouped)
    /** A batch went since the last pull (the cycle's, or one this push ran) (#324). */
    let sentSincePull = false
    /** Pulls in a row made only because the last one was old. */
    let refreshed = 0
    /** Deletions of rows that lost their place to a refused one, decided again in this push (#422). */
    const decidedAgain = new Set<string>()
    for (let guard = 0; items.length > 0 && guard < 100_000; guard++) {
      // A row won a place here and is kept back since (refused, or waiting for a refused one, 8.5, #422), while iCloud
      // still has the row that lost. The deletion of that one does not go: the whole zone is read again instead, and it
      // takes the place. Once per row in a push: one the zone no longer has cannot come back, and its deletion may go.
      const lostToRefused = (await this.lostToRefused(items)).filter((n) => !decidedAgain.has(n))
      if (lostToRefused.length > 0) {
        for (const n of lostToRefused) decidedAgain.add(n)
        await this.db.tx(async (t) => {
          await assertEpoch(t, ctx.epoch)
          await kvWriteJson(t, KV_KEYS.syncTokens, { ...(await readTokens(t)), zone: null })
        })
        const pulled = await this.pull(ctx)
        if (pulled.kind !== 'ok') return { pushed, hadConflicts, ended: pulled }
        sentSincePull = false
        high = await this.maxSeq()
        items = await this.plan(ctx, high, ungrouped)
        continue
      }
      const batch = this.nextBatch(items)
      // A deletion this device derived from a deleted parent goes only after the zone is
      // fetched again, right before its batch, when a batch went since the last pull (8.4,
      // #324): a series split elsewhere may have moved that override off its deleted master
      // meanwhile, and the pull applies the move and drops the deletion (8.2 steps 4.1 and 6).
      // The same when the last fetch is old (#407): iOS can suspend the app between the pull and
      // the push, for hours, and a whole Replace fits in that. At most REFRESH_PULLS in a row, for a
      // connection on which every fetch takes that long.
      // CloudKit deletions are unconditional, so this narrows the window; it cannot close it.
      const old = refreshed < REFRESH_PULLS && Math.abs(this.now().getTime() - this.fetchedAt) > FRESH_FETCH_MS
      if ((sentSincePull || old) && (await this.holdsDerivedDeletion(batch))) {
        refreshed = sentSincePull ? 0 : refreshed + 1
        sentSincePull = false
        const pulled = await this.pull(ctx)
        if (pulled.kind !== 'ok') return { pushed, hadConflicts, ended: pulled }
        high = await this.maxSeq()
        items = await this.plan(ctx, high, ungrouped)
        continue
      }
      sentSincePull = true
      refreshed = 0
      await this.guard(ctx)
      const sends = batch.flatMap((b) => (b.op.kind === 'save' ? [{ name: b.name, stamp: b.stamp }] : []))
      await this.noteInflight(ctx, sends)
      const res = await this.sendAtomic(
        ctx,
        batch.map((b) => b.op),
        sends,
        (saved, deleted) => this.ack(ctx, batch, high, saved, deleted)
      )
      await this.ack(ctx, batch, high, res.saved, res.deleted)
      pushed += res.saved.length + res.deleted.length
      if (res.ok) {
        failuresInRow = 0
        items = items.slice(batch.length)
        continue
      }
      // The batch failed: handle each record's failure, then send it again once (8.1 step 3).
      if (res.conflicts.length > 0) {
        hadConflicts = true
        let records = res.conflicts.map((c) => c.server).filter((r) => r.type === RECORD_TYPES.row)
        // An override the server's version puts under another master (a series split on
        // another device): pulled first, so the old master's deletion, when it has been
        // sent, is resolved with it and the move survives this device's edit (8.2 step 5,
        // #288). A record the pull decided (its version known here changed, or it was
        // deleted) is not resolved again with the older version the conflict returned:
        // the resend conflicts again with the newer one if it must.
        if (await this.movedElsewhere(records)) {
          const before = new Map<string, string>()
          for (const r of records) before.set(r.name, await this.recordState(r.name))
          const pulled = await this.pull(ctx)
          if (pulled.kind !== 'ok') return { pushed, hadConflicts, ended: pulled }
          sentSincePull = false
          const kept: RemoteRecord[] = []
          for (const r of records) if ((await this.recordState(r.name)) === before.get(r.name)) kept.push(r)
          records = kept
        }
        const r = await this.applyTx(ctx, { mode: 'conflict', records, deletions: [], dropUpTo: high })
        if (r.paused) return { pushed, hadConflicts, paused: r.paused }
      }
      if (res.gone.length > 0) {
        // unknownItem on a save: the record was deleted meanwhile, a pulled deletion (8.4). It
        // is pulled, so it arrives with what else changed since: an override a series split
        // moved off a deleted master is moved before the deletion's cascade (8.2 step 5,
        // #286). A deletion the feed does not carry is applied as it is, but only to the
        // version this device had: if the pull brought a newer one (the record was created
        // again meanwhile, a Replace), that version stands, whether it was applied or is
        // held in quarantine here (a stricter build, a parent not here yet).
        const before = new Map<string, string | null>()
        for (const name of res.gone) {
          const tag = await this.liveTag(name)
          if (tag !== undefined) before.set(name, tag)
        }
        const pulled = await this.pull(ctx)
        if (pulled.kind !== 'ok') return { pushed, hadConflicts, ended: pulled }
        sentSincePull = false
        const gone: string[] = []
        for (const [name, tag] of before) if ((await this.liveTag(name)) === tag && !(await this.newerHeld(name, tag))) gone.push(name)
        if (gone.length > 0) await this.applyTx(ctx, { mode: 'conflict', records: [], deletions: gone, dropUpTo: high })
      }
      // Only a save is held back. A deletion never is: its parent's deletion, sent
      // after it, would leave the child in the cloud without its parent, and the
      // push cannot tell a deleted row's parent. It waits like any other failure,
      // and the device pauses on it when it keeps being refused.
      // A group of key-holding saves CloudKit cannot take in one request (limitExceeded for
      // each of them) is not held back: it is sent again without the group (#292).
      const dropped = new Set<string>()
      for (const g of new Set(batch.flatMap((b) => (b.group ? [b.group] : [])))) {
        const members = batch.filter((b) => b.group === g)
        if (members.length > 1 && !ungrouped.has(g) && members.every((m) => res.failed.some((f) => f.name === m.name && f.code === 'limitExceeded'))) {
          ungrouped.add(g)
          dropped.add(g)
        }
      }
      // A batch whose only failures are those of a group just dropped does not count as a
      // failure of the push (#314): the rest goes without the group in the same push, and a
      // refusal there still gets its own resend. Bounded: `ungrouped` only grows.
      const onlyDropped =
        dropped.size > 0 &&
        res.conflicts.length === 0 &&
        res.gone.length === 0 &&
        res.failed.every((f) => f.code === 'limitExceeded' && batch.some((b) => b.name === f.name && b.group !== undefined && dropped.has(b.group)))
      const permanent = res.failed.filter(
        (f) => PERMANENT_RECORD_CODES.has(f.code) && batch.some((b) => b.name === f.name && b.op.kind === 'save' && !(b.group && ungrouped.has(b.group) && f.code === 'limitExceeded'))
      )
      if (permanent.length > 0) {
        await this.db.tx(async (t) => {
          await assertEpoch(t, ctx.epoch)
          const hb = await readHeldBack(t)
          for (const f of permanent) {
            const item = batch.find((b) => b.name === f.name)
            if (item) hb[item.name] = { seq: item.seq, code: f.code, build: this.build } satisfies HeldBackEntry
          }
          await kvWriteJson(t, KV_KEYS.syncHeldBack, hb)
          await writeStatus(t, await this.counts(t))
        })
      }
      const other = res.failed.filter((f) => !permanent.includes(f) && !(f.code === 'limitExceeded' && batch.some((b) => b.name === f.name && b.group && ungrouped.has(b.group))))
      if (other.length > 0) {
        const retry = Math.max(0, ...other.map((f) => f.retryAfterSeconds ?? 0))
        const refused = other.find((f) => PERMANENT_RECORD_CODES.has(f.code))
        if (refused && (await this.noteRefusedDeletion(ctx, refused))) {
          return { pushed, hadConflicts, stop: { code: refused.code, paused: 'deletion_refused', record: refused.name } }
        }
        const code = other.some((f) => f.code === 'quotaExceeded') ? 'quotaExceeded' : other[0].code
        return { pushed, hadConflicts, stop: { code, retryAfterSeconds: retry || undefined } }
      }
      if (!onlyDropped) failuresInRow++
      if (failuresInRow >= 2) return { pushed, hadConflicts, stop: { code: 'batchFailed' } }
      // Planned again with what the resolution logged (a merged row, the orphan rule): a
      // child's deletion it logged goes with its parent's, and a merged override with its
      // old master's deletion, not one push later.
      high = await this.maxSeq()
      items = await this.plan(ctx, high, ungrouped)
    }
    return { pushed, hadConflicts }
  }

  /**
   * One atomic request of the push or the upload. The stamps of saves it certainly did
   * not save leave sync.inflight (8.3 rule 4 keeps only those that may be in the cloud):
   * the records a failed batch answered for, and every save of a call refused whole or
   * never sent. After `responseLost` they stay: the request may have been applied. Only
   * the stamps this request carried go; an earlier send of the record whose answer never
   * came keeps its stamp. A call whose earlier halves saved before a later half threw
   * (4.2) carries those on the error: `acknowledge` records them, and their stamps stay
   * until it does.
   */
  private async sendAtomic(
    ctx: Ctx,
    ops: readonly BatchOp[],
    sends: readonly { name: string; stamp: string }[],
    acknowledge?: (saved: ModifyResult['saved'], deleted: readonly string[]) => Promise<void>
  ): Promise<ModifyResult> {
    let res: ModifyResult
    try {
      res = await this.transport.modifyAtomic(ctx.zone, ops)
    } catch (err) {
      if (err instanceof SyncTransportError) {
        const earlier = err.partial ?? { saved: [], deleted: [] }
        if (acknowledge) await acknowledge(earlier.saved, earlier.deleted)
        if (NOTHING_SAVED_CODES.has(err.code)) {
          const saved = new Set(earlier.saved.map((x) => x.name))
          await this.forgetInflight(ctx, sends.filter((x) => !saved.has(x.name)))
        }
      }
      throw err
    }
    if (!res.ok) {
      const saved = new Set(res.saved.map((x) => x.name))
      await this.forgetInflight(ctx, sends.filter((x) => !saved.has(x.name)))
    }
    return res
  }

  private async forgetInflight(ctx: Ctx, sends: readonly { name: string; stamp: string }[]): Promise<void> {
    if (sends.length === 0) return
    try {
      await this.db.tx(async (t) => {
        await assertEpoch(t, ctx.epoch)
        await forgetSends(t, sends)
      })
    } catch (err) {
      if (!(err instanceof EpochChangedError)) throw err
    }
  }

  /** What this device knows of a record: its sync_records entry and its quarantined version. */
  private async recordState(name: string): Promise<string> {
    const p = parseRecordName(name)
    if (!p) return ''
    const k = await this.db.get<{ change_tag: string | null; deleted: number }>('SELECT change_tag, deleted FROM sync_records WHERE table_name = ? AND row_id = ?', [
      p.table,
      p.rowId,
    ])
    const q = await this.db.get<{ change_tag: string }>('SELECT change_tag FROM sync_quarantine WHERE record_name = ?', [name])
    return JSON.stringify([k?.change_tag ?? null, k?.deleted ?? null, q?.change_tag ?? null])
  }

  /** The next batch: at most batchSize items, never splitting a group (one larger than a batch goes alone). */
  private nextBatch(items: readonly PushItem[]): PushItem[] {
    let end = Math.min(this.batchSize, items.length)
    const g = items[end - 1]?.group
    if (g !== undefined && end < items.length && items[end].group === g) {
      let start = end - 1
      while (start > 0 && items[start - 1].group === g) start--
      if (start > 0) end = start
      else while (end < items.length && items[end].group === g) end++
    }
    return items.slice(0, end)
  }

  /**
   * Whether a batch holds a deletion this device derived from a deleted parent: one noted as
   * such (sync.followedDeletions, #407), or of a record it holds only in quarantine, with no
   * row here and no live sync_records entry, so no person here ever had it (8.2 step 4.1, 8.4,
   * #291, #321).
   */
  private async holdsDerivedDeletion(batch: readonly PushItem[]): Promise<boolean> {
    if (!batch.some((item) => item.op.kind === 'delete')) return false
    const followed = (await readFollowedDeletions(this.db)).rows
    for (const item of batch) {
      if (item.op.kind !== 'delete') continue
      if (item.name in followed) return true
      if (!(await this.db.get('SELECT 1 AS x FROM sync_quarantine WHERE record_name = ?', [item.name]))) continue
      if ((await this.isLive(item.name)) || (await this.db.get(`SELECT 1 AS x FROM "${item.table}" WHERE id = ?`, [item.id]))) continue
      return true
    }
    return false
  }

  /** The planned deletions of rows that lost their place to a row that is kept back and not in iCloud (8.5, #422). */
  private async lostToRefused(items: readonly PushItem[]): Promise<string[]> {
    const { folds } = await readFollowedDeletions(this.db)
    if (Object.keys(folds).length === 0) return []
    const keptBack = await readKeptBack(this.db)
    const out: string[] = []
    for (const { name, op } of items) {
      const winner = op.kind === 'delete' ? folds[name] : undefined
      if (winner !== undefined && keptBack.has(winner) && !(await this.isLive(winner))) out.push(name)
    }
    return out
  }

  /** Whether a server version is one of a series, or of an override and names another master than this device's row does (#288). */
  private async movedElsewhere(records: readonly RemoteRecord[]): Promise<boolean> {
    for (const rec of records) {
      if (parseRecordName(rec.name)?.table !== 'events') continue
      const theirs = this.zoneRow(rec)?.recurrence_parent_id ?? null
      const local = await this.db.get<{ recurrence_parent_id: string | null; recurrence_rule: string | null }>(
        'SELECT recurrence_parent_id, recurrence_rule FROM events WHERE id = ?',
        [parseRecordName(rec.name)!.rowId]
      )
      if (local && (local.recurrence_parent_id ?? null) !== theirs) return true
      // A series: if a split ended it there, also on the day where it ends here, the new series is in the zone too and takes over its later days (8.11 rule 4).
      if (local && local.recurrence_rule !== null) return true
    }
    return false
  }

  /**
   * A deletion this device makes deletes the records it holds only in quarantine
   * that reference the deleted row through ON DELETE CASCADE (8.4, #291): a local
   * cascade has nothing to remove for them, and the zone would keep them, orphaned.
   * Their deletions are logged ahead of the push, and the parent's deletion is
   * logged again after them, so within a table the children go first. Each is noted
   * with the deleted parent it goes with (sync.followedDeletions, #407): a Replace can
   * bring that parent back before the deletion is sent.
   */
  private async deleteQuarantinedChildren(ctx: Ctx): Promise<void> {
    const held = await this.db.all<{ record_name: string; table_name: string; row_id: string; shape: number; data: string }>(
      'SELECT record_name, table_name, row_id, shape, data FROM sync_quarantine ORDER BY record_name'
    )
    if (held.length === 0) return
    const deleted = new Set(
      (
        await this.db.all<{ table_name: string; row_id: string }>(
          `SELECT c.table_name, c.row_id FROM change_log c
             JOIN (SELECT max(seq) AS seq FROM change_log GROUP BY table_name, row_id) last ON last.seq = c.seq
            WHERE c.op = 'D'`
        )
      ).map((r) => recordName(r.table_name, r.row_id))
    )
    if (deleted.size === 0) return
    const children: { table: string; id: string }[] = []
    const parents = new Map<string, { table: string; id: string }>()
    const followed = await readFollowedDeletions(this.db)
    for (let changed = true; changed; ) {
      changed = false
      for (const h of held) {
        if (deleted.has(h.record_name) || !isSyncTable(h.table_name)) continue
        let row: Record<string, unknown>
        try {
          const data: unknown = JSON.parse(h.data)
          if (typeof data !== 'object' || data === null || Array.isArray(data) || h.shape > this.codec.shape) continue
          row = upgradeRow(h.table_name, data as Record<string, unknown>, h.shape, this.codec)
        } catch {
          continue
        }
        const parent = (await this.foreignKeys(h.table_name))
          .filter((fk) => !fk.setNull && row[fk.from] !== null && row[fk.from] !== undefined)
          .map((fk) => ({ table: fk.table, id: String(row[fk.from]) }))
          .find((p) => deleted.has(recordName(p.table, p.id)))
        if (!parent) continue
        // A row here is removed by its own cascade, or is under another parent.
        if (await this.db.get(`SELECT 1 AS x FROM "${h.table_name}" WHERE id = ?`, [h.row_id])) continue
        children.push({ table: h.table_name, id: h.row_id })
        const parentName = recordName(parent.table, parent.id)
        parents.set(parentName, parent)
        const run = followed.rows[parentName] ?? parentName
        followed.rows[h.record_name] = run
        if (run !== '') followed.runs[run] = [...new Set([...(followed.runs[run] ?? []), parentName])]
        deleted.add(h.record_name)
        changed = true
      }
    }
    if (children.length === 0) return
    await this.db.tx(async (t) => {
      await assertEpoch(t, ctx.epoch)
      for (const c of children) await t.run(`INSERT INTO change_log (table_name, row_id, op) VALUES (?, ?, 'D')`, [c.table, c.id])
      const derived = new Set(children.map((c) => recordName(c.table, c.id)))
      for (const [name, p] of parents) {
        if (!derived.has(name) && children.some((c) => c.table === p.table)) await t.run(`INSERT INTO change_log (table_name, row_id, op) VALUES (?, ?, 'D')`, [p.table, p.id])
      }
      await writeFollowedDeletions(t, followed)
    })
  }

  // -------------------------------------------------------------------------
  // Turning sync on, the first upload and Replace (7.2, 8.1 step 6, 11.2)
  // -------------------------------------------------------------------------

  private async localHouseholdId(d: Driver = this.db): Promise<string | null> {
    return (await d.get<{ id: string }>('SELECT id FROM households'))?.id ?? null
  }

  /** One transaction that turns sync on with a new epoch and the upload marker (7.2 step 3). */
  private async startUpload(zone: ZoneRef, mode: UploadMarker['mode'], found?: ReplaceZone, how?: UploadMarker['how']): Promise<void> {
    await this.db.tx(async (t) => {
      await t.run(`DELETE FROM kv WHERE key LIKE 'sync.%'`)
      await t.run('DELETE FROM sync_records')
      await t.run('DELETE FROM sync_quarantine')
      await t.run('DELETE FROM sync_files')
      // Nothing of this device is in iCloud yet: what an upload saved there went with that household.
      if (mode === 'first') await kvDelete(t, KV_KEYS.uploadedPantry)
      await kvWrite(t, KV_KEYS.syncEnabled, '1')
      await kvWrite(t, KV_KEYS.syncEpoch, newEpoch())
      // The upload sends every albums and media row too (phase 5).
      await markMediaBaseline(t)
      await kvWriteJson(t, KV_KEYS.syncZone, { scope: this.transport.scope, zoneName: zone.zoneName, ownerName: zone.ownerName } satisfies StoredZone)
      const marker: UploadMarker = { mode, ...(how ? { how } : {}), high: await this.maxSeq(t), table: null, afterId: null, shape: this.codec.shape }
      await kvWriteJson(t, KV_KEYS.syncUpload, marker)
      if (found) await kvWriteJson(t, KV_KEYS.syncReplaceZone, found)
      await kvWrite(t, KV_KEYS.syncQuarantineChecked, this.recheckKey)
    })
  }

  /**
   * Turn sync on (7.2). Creates the zone and Meta when they are missing and
   * starts the first upload (the scheduler then runs it), or says what the
   * person has to choose.
   */
  async turnOn(): Promise<TurnOnResult> {
    if ((await currentEpoch(this.db)) !== null) return { kind: 'already_on' }
    if (this.transport.scope !== 'private') return { kind: 'not_owner' }
    const status = await this.transport.accountStatus()
    if (status !== 'available') return { kind: 'no_account', status }
    const householdId = await this.localHouseholdId()
    if (!householdId) return { kind: 'no_household' }
    const zones = await this.transport.findZones()
    const zone = zones.private.find((z) => z.zoneName === ZONE_NAME) ?? (await this.transport.createZone(ZONE_NAME))
    let metaRec = await this.transport.fetchMeta(zone)
    if (!metaRec) {
      const heartbeatAt = this.nowIso()
      await noteFirstUpload(this.db, [heartbeatAt])
      const created = await this.transport.createMeta(zone, {
        proto: SYNC_PROTOCOL_VERSION,
        householdId,
        ready: 0,
        uploader: await this.deviceId(),
        heartbeatAt,
      })
      if (created.created) {
        await this.startUpload(zone, 'first')
        return { kind: 'uploading', mode: 'first' }
      }
      metaRec = created.server
    }
    const meta = readMeta(metaRec)
    if (meta.proto > SYNC_PROTOCOL_VERSION) return { kind: 'update_required' }
    if (meta.ready === 1) return { kind: 'choose', zone, householdId: meta.householdId }
    // This device's own upload stopped (Turn off, a crash). A first upload starts over through Replace. After a Replace
    // the other devices went on with the household, and a new one would delete what they added, so a person chooses (#432).
    const mine = meta.uploader === (await this.deviceId())
    if (mine && (await isFirstUpload(this.db, meta.heartbeatAt))) return this.replace(zone)
    if (mine) return { kind: 'stalled', zone, householdId: meta.householdId, mine }
    if (!(await uploadStopped(this.db, metaRec.changeTag, this.now().getTime()))) return { kind: 'busy' }
    return { kind: 'stalled', zone, householdId: meta.householdId, mine }
  }

  /**
   * Replace iCloud with this device's data (11.2): claim Meta with a
   * conditional save, then the resumable upload in 'replace' mode.
   *
   * With `merge` (7.2 step 4, #432) the upload deletes nothing but what a person deleted here. It takes every record in
   * the zone for one that another device changed since, so of two versions of a row the later one stays (#413).
   */
  async replace(zone?: ZoneRef, opts: { merge?: boolean } = {}): Promise<TurnOnResult> {
    if (this.transport.scope !== 'private') return { kind: 'not_owner' }
    const householdId = await this.localHouseholdId()
    if (!householdId) return { kind: 'no_household' }
    const z = zone ?? (await this.transport.findZones()).private.find((x) => x.zoneName === ZONE_NAME)
    if (!z) return this.turnOn()
    const metaRec = await this.transport.fetchMeta(z)
    const claim: MetaFields = {
      proto: SYNC_PROTOCOL_VERSION,
      householdId,
      ready: 0,
      uploader: await this.deviceId(),
      heartbeatAt: this.nowIso(),
    }
    if (!metaRec) {
      await noteFirstUpload(this.db, [claim.heartbeatAt])
      const created = await this.transport.createMeta(z, claim)
      if (!created.created) return { kind: 'conflict' }
      await this.startUpload(z, 'first')
      return { kind: 'uploading', mode: 'first' }
    }
    if (readMeta(metaRec).proto > SYNC_PROTOCOL_VERSION) return { kind: 'update_required' }
    // A record of a newer shape would be overwritten with this build's older
    // row (dropping its newer columns), or deleted as a table this build does
    // not know: Replace is refused before anything changes (8.7, 11.2).
    const { records } = await this.fetchAll(null, z, null)
    if (records.some((r) => isNewerShape(r, this.codec))) return { kind: 'update_required' }
    if (opts.merge && records.some((r) => parseRecordName(r.name)?.table === 'households' && r.name !== recordName('households', householdId))) {
      return { kind: 'other_household' }
    }
    // Read before the claim: what another device sends from here on stays (#413).
    const found = opts.merge ? allElsewhere(await this.replaceZone(records)) : await this.replaceZone(records)
    const was = readMeta(metaRec)
    const first = was.ready === 0 && (await isFirstUpload(this.db, was.heartbeatAt))
    if (first) await noteFirstUpload(this.db, [was.heartbeatAt, claim.heartbeatAt])
    const saved = await this.transport.saveMeta(z, claim, metaRec.systemFields)
    if (!saved.ok) return { kind: 'conflict' }
    await this.startUpload(z, 'replace', found, opts.merge ? 'merge' : first ? 'first' : undefined)
    return { kind: 'uploading', mode: 'replace' }
  }

  /** What a Replace remembers of the zone it found (sync.replaceZone). */
  private async replaceZone(records: readonly RemoteRecord[]): Promise<ReplaceZone> {
    const zoneRecords = new Map(records.map((r) => [r.name, r]))
    const names = await this.lackedRecords(zoneRecords, () => true)
    const lacked = Object.fromEntries(names.map((n) => [n.name, zoneRecords.get(n.name)!.changeTag]))
    // A row without a pending change was in iCloud. One with a pending change may never have been: its insert, or the
    // entry of a row that an earlier upload held back. It counts only when the zone has it.
    const sent = await this.db.all<{ id: string }>(
      `SELECT id FROM pantry_items WHERE id NOT IN (SELECT row_id FROM change_log WHERE table_name = 'pantry_items')`
    )
    const had = Object.fromEntries(sent.map((r) => [recordName('pantry_items', r.id), '']))
    // And one that an upload saved before it stopped, whose entry is still there (#432).
    for (const id of (await kvReadJson<string[]>(this.db, KV_KEYS.uploadedPantry)) ?? []) had[recordName('pantry_items', id)] = ''
    for (const [name, rec] of zoneRecords) {
      const p = parseRecordName(name)
      if (p && isSyncTable(p.table) && !(name in lacked)) had[name] = rec.changeTag
    }
    return { lacked, had }
  }

  /**
   * Replace: the records in the zone that this device lacks and does not delete (11.2 step 4, #413). Once other devices
   * stop waiting for a Replace that stopped, their changes go to the zone, also those that had waited, and one that goes
   * on days later would take them away. So it deletes a record only as it found it when it was chosen, or when a person
   * here deleted the row since. A record added or changed after that stays, with the records it references, so it is not
   * left without its parent. Not one of another household, or one whose parent is gone or goes.
   *
   * A record also stays when it may have won over a row of this device (8.5): the Replace had saved that row, and another
   * device deleted it since for this one. Without it both would be gone.
   *
   * `theirs` are the rows here that another device changed in the zone since, and nobody here did (changedElsewhere).
   * That version stays too, with what it references: people went on using the other devices, and a pantry item can have
   * the amount of one added there meanwhile, which is gone from iCloud (8.5). Not one that references a record that goes.
   */
  private async keptRecords(zoneRecords: Map<string, RemoteRecord>, found: ReplaceZone, { high, how }: UploadMarker): Promise<{ kept: Set<string>; theirs: Set<string> }> {
    // A restore logs a deletion of every row it replaces, and then an insert of each it brings, the household first. Those
    // deletions are no person's, so for a merge only later ones count: what the backup did not have stays (#432).
    const restored = how === 'merge' ? await this.db.get<{ seq: number | null }>(`SELECT max(seq) AS seq FROM change_log WHERE table_name = 'households' AND op = 'I'`) : null
    const deleted = new Set(
      (await this.db.all<{ table_name: string; row_id: string }>(`SELECT DISTINCT table_name, row_id FROM change_log WHERE op = 'D' AND seq > ?`, [restored?.seq ?? 0])).map((r) => recordName(r.table_name, r.row_id))
    )
    const lacked = new Set((await this.lackedRecords(zoneRecords, () => true)).map((n) => n.name))
    const rowOf = (name: string) => {
      const rec = zoneRecords.get(name)
      return rec ? this.zoneRow(rec) : null
    }
    /** Whether the record can stay, with everything it goes with; false for one that is asked about again on the way. */
    const answers = new Map<string, boolean>()
    const canStay = async (name: string): Promise<boolean> => {
      const known = answers.get(name)
      if (known !== undefined) return known
      answers.set(name, false)
      const p = parseRecordName(name)
      const row = rowOf(name)
      let ok = !!p && (await this.hasRow(p.table, p.rowId))
      if (!ok && p && row && p.table !== 'households' && !deleted.has(name)) {
        ok = true
        for (const parent of await this.cascadeParents(p.table, row)) if (ok && !(await canStay(parent))) ok = false
      }
      answers.set(name, ok)
      return ok
    }
    const kept = new Set<string>()
    if (how === 'merge') {
      // Everything but what was deleted here, and what goes with that. So also a record this device cannot read.
      for (const name of lacked) if (!deleted.has(name)) kept.add(name)
      for (let more = true; more; ) {
        more = false
        for (const name of kept) {
          const row = rowOf(name)
          const parents = row ? await this.cascadeParents(parseRecordName(name)!.table, row) : []
          if (parents.some((p) => lacked.has(p) && !kept.has(p))) more = kept.delete(name)
        }
      }
    }
    const keep = async (name: string): Promise<void> => {
      if (kept.has(name) || !lacked.has(name) || !(await canStay(name))) return
      kept.add(name)
      for (const parent of await this.parentsOf(parseRecordName(name)!.table, rowOf(name) as BackupRow)) await keep(parent)
    }
    const lost = await this.lostKeys(zoneRecords)
    const won = async (name: string) => {
      const p = parseRecordName(name)!
      const row = lost.size > 0 ? rowOf(name) : null
      const key = row ? await this.collisionKey(p.table, row) : null
      return key !== null && lost.has(key)
    }
    for (const name of lacked) if (await won(name)) await keep(name)
    for (const name of lacked) if (name in found.lacked ? found.lacked[name] !== zoneRecords.get(name)!.changeTag : !deleted.has(name)) await keep(name)
    const theirs = new Set<string>()
    for (const [name, row] of await this.changedElsewhere(zoneRecords, found, high, how === 'merge')) {
      const { table } = parseRecordName(name)!
      const parents = await this.parentsOf(table, row)
      let ok = true
      // In a merge a later version also stays when it only refers to a record that goes (a dinner's recipe): the pull
      // after it clears that (8.4).
      for (const parent of how === 'merge' ? await this.cascadeParents(table, row) : parents) if (ok && !(await canStay(parent))) ok = false
      if (!ok) continue
      theirs.add(name)
      for (const parent of parents) await keep(parent)
    }
    return { kept, theirs }
  }

  /**
   * Replace: the zone's versions of the rows here that another device changed there since it was chosen, and nobody here
   * did (#413). Five of them do not count. One older than the version here, by their stamps (8.3): a person here edited
   * the row after that, while sync was off, and the other device sent its edit only now. One with no valid stamp, which
   * no device can apply, counts as older. A version that differs only in references that were cleared when the row they
   * named was deleted there: the Replace brings that row back, and the reference with it. One of a member removed
   * here: a removal stands (8.4). One of an edited occurrence that a split made here moved to a series the zone did not
   * have: the zone still has it under the series it left. And one of a series that a split made here ends sooner than in the zone: without that
   * end the days after it would show twice, once for each of the two series (8.1 step 3).
   *
   * In a merge (#432) the later version stays, whoever made it and whenever: so this looks at every record, and an edit
   * made here since does not count more than another. A version that is the same as the one here is not sent again: with
   * a new stamp it would win over an edit that another device could not send yet. And a member removed there stays removed.
   * An edited occurrence that a split moved to a new series, here or there, stays in that one.
   */
  private async changedElsewhere(zoneRecords: ReadonlyMap<string, RemoteRecord>, found: ReplaceZone, high: number, merge: boolean): Promise<Map<string, BackupRow>> {
    const out = new Map<string, BackupRow>()
    const deviceId = await this.deviceId()
    // A row that is new since then, and that this Replace saved, can have been changed there too (#436).
    const saved = merge ? [] : await this.db.all<{ table_name: string; row_id: string; change_tag: string }>(`SELECT table_name, row_id, change_tag FROM sync_records WHERE deleted = 0 AND change_tag <> ''`)
    // The entry that the Replace wrote for a row it could not send is no edit of a person here (#436).
    const held = await this.replaceHeld(this.db)
    const known = new Map([...saved.map((r) => [recordName(r.table_name, r.row_id), r.change_tag] as const), ...Object.entries(found.had)])
    for (const [name, tag] of merge ? [...zoneRecords.keys()].map((n) => [n, ''] as const) : known) {
      const rec = zoneRecords.get(name)
      const p = parseRecordName(name)
      // The tag of its own save, by an earlier run, is not another device's.
      if (!rec || !p || !isSyncTable(p.table) || rec.changeTag === tag || rec.changeTag === (await this.liveTag(name))) continue
      const row = this.zoneRow(rec)
      const own = await this.db.get<BackupRow>(`SELECT * FROM "${p.table}" WHERE id = ?`, [p.rowId])
      if (!row || !own || (!merge && (await this.db.get('SELECT 1 AS x FROM change_log WHERE table_name = ? AND row_id = ? AND seq > ?', [p.table, p.rowId, Math.max(high, held[name] ?? 0)])))) continue
      if (!isStamp(rec.fields.stamp)) continue
      const differs = Object.keys(own).filter((c) => c !== 'updated_at' && (row[c] ?? null) !== own[c])
      if (merge && (differs.length === 0 || (p.table === 'members' && (row.deleted_at ?? null) !== null))) {
        out.set(name, row as BackupRow)
        continue
      }
      if (merge && p.table === 'events' && own.recurrence_parent_id !== null && (row.recurrence_parent_id ?? null) !== null && row.recurrence_parent_id !== own.recurrence_parent_id) {
        // Only a split moves an occurrence, and it creates the series it moves it to: the version under the newer one stays (8.3).
        const [mine, other] = [String(own.recurrence_parent_id), String(row.recurrence_parent_id)]
        const created = async (id: string, there: RemoteRecord | undefined) =>
          String((await this.db.get<{ created_at: string }>('SELECT created_at FROM events WHERE id = ?', [id]))?.created_at ?? (there && this.zoneRow(there)?.created_at) ?? '')
        const [a, b] = [await created(mine, undefined), await created(other, zoneRecords.get(recordName('events', other)))]
        if (b > a || (b === a && other > mine)) out.set(name, row as BackupRow)
        continue
      }
      if (compareStamps(rec.fields.stamp, nextStamp(own.updated_at, null, deviceId)) < 0) continue
      if (p.table === 'members' && own.deleted_at !== null && (row.deleted_at ?? null) === null) continue
      // An occurrence that a split made here moved to a new series: under the series it left, its day would show twice.
      if (p.table === 'events' && own.recurrence_parent_id !== null && own.recurrence_parent_id !== row.recurrence_parent_id && found.had[recordName('events', String(own.recurrence_parent_id))] === undefined) continue
      if (p.table === 'events' && own.recurrence_parent_id === null && own.recurrence_rule !== null && seriesEnds(String(own.recurrence_rule))) {
        // In a merge only a split made here counts, not any edit: others may have made the series longer since.
        // An entry above `high` is the Replace's own here (above).
        const changed = merge ? await this.splitHere(own, high, held[name] ?? 0) : await this.db.get(`SELECT 1 AS x FROM change_log WHERE table_name = 'events' AND row_id = ? AND seq <= ?`, [p.rowId, high])
        if (changed && this.endsSooner({ rule: String(own.recurrence_rule), start: String(own.start_time) }, rec)) continue
      }
      const fks = await this.foreignKeys(p.table)
      const cleared = (col: string) =>
        (row[col] ?? null) === null && fks.some((fk) => fk.setNull && fk.from === col && !zoneRecords.has(recordName(fk.table, String(own[col]))))
      if (differs.length > 0 && differs.every(cleared)) continue
      out.set(name, row as BackupRow)
    }
    return out
  }

  /**
   * Whether a series that ends may have been split here: it was edited here, and a series created here starts after
   * that end. What a restore logged is no person's (keptRecords), so only entries after it count,
   * and not those that this upload wrote for a row it could not send, from `high` up to `held` (sync.replaceHeld, #436).
   */
  private async splitHere(own: BackupRow, high: number, held: number): Promise<boolean> {
    const since = `seq > coalesce((SELECT max(seq) FROM change_log WHERE table_name = 'households' AND op = 'I'), 0)`
    if (!(await this.db.get(`SELECT 1 AS x FROM change_log WHERE table_name = 'events' AND row_id = ? AND op = 'U' AND ${since} AND (seq <= ? OR seq > ?)`, [own.id as string, high, held]))) return false
    const bound = seriesEndBound(String(own.recurrence_rule), String(own.start_time))
    const later = await this.db.all<{ start_time: string }>(
      `SELECT start_time FROM events WHERE recurrence_rule IS NOT NULL AND start_time > ?
          AND id IN (SELECT row_id FROM change_log WHERE table_name = 'events' AND op = 'I' AND ${since})`,
      [own.start_time as string]
    )
    return later.some((e) => bound === null || e.start_time > bound)
  }

  /** What two rows of a table collide on (8.5), or null: a natural key, or the task, member and household day of a completion. */
  private async collisionKey(table: string, row: Readonly<Record<string, unknown>>): Promise<string | null> {
    const nk = NATURAL_KEYS.find((k) => k.table === table)
    let values: unknown[]
    if (nk) values = nk.columns.map((c) => (table === 'pantry_items' && c === 'name_key' ? (typeof row.name === 'string' ? pantryNameKey(row.name) : null) : row[c]))
    else if (table === 'task_completions') {
      const tz = (await this.db.get<{ timezone: string }>('SELECT timezone FROM households'))?.timezone ?? 'UTC'
      values = [row.task_id, row.member_id, householdDay(row.completed_at, tz)]
    } else return null
    return values.some((v) => v === null || v === undefined) ? null : JSON.stringify([table, ...values])
  }

  /** Replace: the collision keys of the rows here that it saved and that are gone from the zone. */
  private async lostKeys(zoneRecords: ReadonlyMap<string, RemoteRecord>): Promise<Set<string>> {
    const out = new Set<string>()
    for (const table of [...NATURAL_KEYS.map((k) => k.table), 'task_completions']) {
      for (const r of await this.db.all<BackupRow>(`SELECT x.* FROM "${table}" x JOIN sync_records s ON s.table_name = ? AND s.row_id = x.id AND s.deleted = 0`, [table])) {
        if (zoneRecords.has(recordName(table, String(r.id)))) continue
        const key = await this.collisionKey(table, r)
        if (key !== null) out.add(key)
      }
    }
    return out
  }

  /**
   * Replace: the pantry items here that were in iCloud and that others deleted there, before it was chosen or since, while
   * a record of the same name that stays has their amount (8.5): saved again, they would be counted twice.
   */
  private async mergedElsewhere(zoneRecords: Map<string, RemoteRecord>, staying: ReadonlySet<string>, found: ReplaceZone, left: ReadonlySet<string>): Promise<{ name: string; table: string; rowId: string }[]> {
    const keyOf = (name: unknown) => (typeof name === 'string' ? pantryNameKey(name) : null)
    const keys = new Set([...staying].filter((n) => parseRecordName(n)?.table === 'pantry_items').map((n) => keyOf(this.zoneRow(zoneRecords.get(n)!)?.name)))
    if (keys.size === 0) return []
    const out: { name: string; table: string; rowId: string }[] = []
    for (const r of await this.db.all<{ id: string; name: string }>('SELECT id, name FROM pantry_items')) {
      const name = recordName('pantry_items', r.id)
      if (!zoneRecords.has(name) && !left.has(name) && keys.has(keyOf(r.name)) && (name in found.had || (await this.isLive(name)))) out.push({ name, table: 'pantry_items', rowId: r.id })
    }
    return out
  }

  /**
   * Replace: the dinners here that were in iCloud when it was chosen and are gone since, while another device gave their
   * day to a dinner that stays, and what goes with them. Saved again, such a dinner could win the day back, and the other
   * one would be gone. Not one that a person here changed since, or gave an event or a person.
   */
  private async daysGivenAway(
    zoneRecords: ReadonlyMap<string, RemoteRecord>,
    stays: { kept: ReadonlySet<string>; theirs: ReadonlySet<string> },
    found: ReplaceZone,
    high: number
  ): Promise<{ name: string; table: string; rowId: string }[]> {
    const days = new Set<string | null>()
    for (const name of [...stays.kept, ...stays.theirs]) {
      const row = parseRecordName(name)?.table === 'meals' ? this.zoneRow(zoneRecords.get(name)!) : null
      if (row) days.add(await this.collisionKey('meals', row))
    }
    days.delete(null)
    if (days.size === 0) return []
    const changed = async (id: string): Promise<boolean> =>
      !!(await this.db.get(
        `SELECT 1 AS x FROM change_log WHERE seq > ? AND (
           (table_name = 'meals' AND row_id = ?)
           OR (table_name = 'events' AND row_id IN (SELECT id FROM events WHERE meal_id = ?))
           OR (table_name = 'event_members' AND row_id IN (SELECT m.id FROM event_members m JOIN events e ON e.id = m.event_id WHERE e.meal_id = ?)))`,
        [high, id, id, id]
      ))
    const out = new Map<string, { name: string; table: string; rowId: string }>()
    for (const table of ['meals', ...CASCADE_CHILDREN.meals]) {
      for (const row of await this.db.all<BackupRow>(`SELECT * FROM "${table}"`)) {
        const rowId = String(row.id)
        const name = recordName(table, rowId)
        if (zoneRecords.has(name) || !(name in found.had)) continue
        const gone =
          table === 'meals'
            ? days.has(await this.collisionKey(table, row)) && !(await changed(rowId))
            : (await this.cascadeParents(table, row)).some((p) => out.has(p))
        if (gone) out.set(name, { name, table, rowId })
      }
    }
    return [...out.values()]
  }

  /** Delete the household from iCloud (7.2 step 4, 11.1): the zone and its share go; local data stays, sync off. */
  async deleteHouseholdFromCloud(zone: ZoneRef): Promise<void> {
    await this.transport.deleteZone(zone)
    await turnOffSync(this.db)
  }

  /** The next rows of the upload after the marker's cursor, across tables in foreign-key order. */
  private async nextUploadRows(marker: UploadMarker, limit: number): Promise<{ table: string; row: BackupRow; key: string }[]> {
    const out: { table: string; row: BackupRow; key: string }[] = []
    let started = marker.table === null
    for (const table of SYNC_TABLES) {
      if (!started) {
        if (table !== marker.table) continue
        started = true
      }
      const after = table === marker.table ? marker.afterId : null
      const key = uploadKey(table)
      const rows = await this.db.all<BackupRow & { _k: string }>(
        `SELECT *, ${key} AS _k FROM "${table}" ${after === null ? '' : `WHERE ${key} > ?`} ORDER BY _k LIMIT ?`,
        after === null ? [limit - out.length] : [after, limit - out.length]
      )
      for (const r of rows) {
        const { _k, ...row } = r
        out.push({ table, row: row as BackupRow, key: _k })
      }
      if (out.length >= limit) break
    }
    return out
  }

  /**
   * Run (or resume) the first upload or a Replace (8.1 step 6, 11.2). The
   * scheduler calls this instead of a cycle while the marker exists.
   */
  async runUpload(reruns: Reruns = { view: null, count: 0, inARow: 0 }): Promise<CycleResult> {
    const epoch = await currentEpoch(this.db)
    if (epoch === null) return { kind: 'off' }
    let marker0 = await readUploadMarker(this.db)
    const zone = await readZone(this.db)
    if (!marker0 || !zone) return this.cycle()
    // Paused for a newer shape: this build cannot get past that record, so until
    // an app update a run calls nothing. No zone fetch every minute, and no
    // heartbeat, so another device can see the upload as stopped (7.2 step 4).
    const status = await readStatus(this.db)
    if (status.paused === 'newer_shape' && status.pausedBuild === this.build) return { kind: 'paused', reason: 'newer_shape' }
    const ctx: Ctx = { epoch, zone }
    const deviceId = await this.deviceId()
    try {
      // An upload a build before phase 5 started and this one resumes: the albums and media entries logged before
      // it are dropped now, not when it ends, so none logged on this build is dropped later (section 9).
      await this.db.tx(async (t) => {
        await assertEpoch(t, ctx.epoch)
        await startMediaBaseline(t)
      })
      await this.guard(ctx)
      const metaRec = await this.transport.fetchMeta(zone)
      if (!metaRec) return this.turnOffWithNotice(ctx, 'zone_gone')
      let meta = readMeta(metaRec)
      if (meta.uploader !== deviceId) throw new UploadTakenOver()
      let metaFields = metaRec.systemFields
      if (meta.ready === 1) {
        await this.finishUpload(ctx, marker0)
        return { kind: 'uploaded' }
      }
      let lastBeat = -Infinity
      let beat = meta.heartbeatAt
      const saveMeta = async (next: MetaFields) => {
        for (let i = 0; i < 2; i++) {
          await this.guard(ctx)
          if (await isFirstUpload(this.db, beat)) await noteFirstUpload(this.db, [beat, next.heartbeatAt])
          const r = await this.transport.saveMeta(zone, next, metaFields)
          if (r.ok) {
            metaFields = r.systemFields
            meta = next
            beat = next.heartbeatAt
            return
          }
          const server = readMeta(r.server)
          if (server.uploader !== deviceId) throw new UploadTakenOver()
          metaFields = r.server.systemFields
          beat = server.heartbeatAt
        }
        throw new SyncTransportError('serviceUnavailable', 'Meta keeps changing')
      }
      /** Whether it saved one. */
      const heartbeat = async (): Promise<boolean> => {
        const now = this.now().getTime()
        if (now - lastBeat < HEARTBEAT_MS) return false
        await saveMeta({ ...meta, heartbeatAt: this.nowIso() })
        // Suspended meanwhile, for longer than others need to take it for stopped: they may have stopped waiting for it
        // and changed the zone (#413).
        if (marker0?.mode === 'replace' && lastBeat !== -Infinity && Math.abs(now - lastBeat) >= STALE_UPLOAD_MS) throw new UploadSlept()
        lastBeat = now
        return true
      }
      await heartbeat()

      // Replace: the whole zone, for every record's system fields and stamp (11.2 step 2).
      let zoneRecords: Map<string, RemoteRecord> | null = null
      let kept = new Set<string>()
      /** Rows here that it does not save: another device changed them, or merged a pantry item into a kept one. */
      let theirs: { name: string; table: string; rowId: string }[] = []
      /** Rows here that an earlier run is done with. */
      const settled = new Set<string>()
      const leftBefore = await readReplaceLeft(this.db)
      let decides = false
      if (marker0.mode === 'replace') {
        const { view, fetched } = await this.lookAtZone(ctx, reruns)
        // A newer build wrote a record since Replace was chosen: nothing is
        // overwritten or deleted; the upload waits, paused, for an app update.
        if ([...view.records.values()].some((r) => isNewerShape(r, this.codec))) return this.recordError(ctx, 'newer_shape', undefined, 'newer_shape')
        zoneRecords = new Map(view.records)
        const found = await readReplaceZone(this.db)
        decides = !!found
        if (found) {
          await this.forgetReplaceDeletions(ctx, found, marker0.high)
          const stays = await this.keptRecords(zoneRecords, found, marker0)
          kept = stays.kept
          theirs = [...(await this.mergedElsewhere(zoneRecords, new Set([...kept, ...stays.theirs]), found, leftBefore)), ...[...stays.theirs].map((name) => ({ name, ...parseRecordName(name)! })), ...(await this.daysGivenAway(zoneRecords, stays, found, marker0.high))]
        }
        // What earlier runs did with a row stands: they saved it, or left it as another device has it. Gone from the zone,
        // it was deleted there since; with another version, it was edited there since. This run does not save it again.
        // Except one left as another device had it that does not stay any more (a person edited it here since, say): the
        // walk may be past it, so it starts again. The entry below that said it is in iCloud goes.
        const stay = new Set(theirs.map((m) => m.name))
        const edited = new Set(
          (await this.db.all<{ table_name: string; row_id: string }>('SELECT DISTINCT table_name, row_id FROM change_log WHERE seq > ?', [marker0.high])).map((r) => recordName(r.table_name, r.row_id))
        )
        const again: { table_name: string; row_id: string }[] = []
        for (const r of await this.db.all<{ table_name: string; row_id: string; change_tag: string }>('SELECT table_name, row_id, change_tag FROM sync_records WHERE deleted = 0')) {
          const name = recordName(r.table_name, r.row_id)
          if (!zoneRecords.has(name)) settled.add(name)
          else if (r.change_tag === '') {
            if (!stay.has(name)) again.push(r)
          } else if (!edited.has(name)) settled.add(name)
        }
        if (again.length > 0) marker0 = { ...marker0, table: null, afterId: null }
        // The pull after the Replace has to bring what stays, some of it from before the Replace began.
        if (kept.size > 0 || theirs.length > 0) marker0 = { ...marker0, wholeFetch: true }
        const started = marker0
        // The first run's token stays: a resumed Replace still pulls, once it is done, what
        // other devices changed between its runs in rows an earlier run already saved.
        await this.db.tx(async (t) => {
          await assertEpoch(t, ctx.epoch)
          if ((await readTokens(t)).zone === null) await kvWriteJson(t, KV_KEYS.syncTokens, { zone: view.token, db: null })
          await noteOverrideMasters(t, this.overrideVersions(view.records.values()), true)
          // The File records in the zone (phase 5): the pulls after the Replace start from this token, so they would
          // never see them otherwise. Those no row here names are deleted once the Replace is done (./files.ts).
          await noteFileRecords(t, fetched.files, [])
          if (started.wholeFetch) await kvWriteJson(t, KV_KEYS.syncUpload, started)
          for (const r of again) await t.run('DELETE FROM sync_records WHERE table_name = ? AND row_id = ?', [r.table_name, r.row_id])
          // Known in iCloud, with no version this device has: that pull brings the one that is there. One that is gone it
          // takes off this device, before the item that has its amount arrives.
          for (const m of theirs) {
            await t.run(
              `INSERT INTO sync_records (table_name, row_id, change_tag, system_fields, stamp, deleted, deleted_at)
               VALUES (?, ?, '', '', ?, 0, NULL)
               ON CONFLICT (table_name, row_id) DO UPDATE SET deleted = 0, deleted_at = NULL`,
              [m.table, m.rowId, makeStamp(EPOCH_ISO, 'unknown')]
            )
          }
        })
      }

      for (const m of theirs) settled.add(m.name)
      let marker = marker0
      const run: UploadRun = {
        live: new Map(),
        keysWait: new Set(marker0.waitTables ?? []),
        prepared: new Set(),
        queue: [],
        handled: new Set(settled),
        deferred: new Set(),
        // A Replace a build before shape 3 chose: its question did not name photos, so it deletes none.
        keepTables: (marker0.shape ?? 0) < MEDIA_SYNC_SHAPE ? new Set(['albums', 'media']) : new Set(),
        kept,
        settled,
        broughtBack: new Set(),
        left: leftBefore,
        reruns,
        decides,
        // Other devices that change something before every deletion do not keep it from ever going (#436).
        looked: reruns.inARow >= REREADS_BEFORE_DELETION,
      }
      const waitTables = () => (run.keysWait.size > 0 ? { waitTables: [...run.keysWait] } : {})
      for (;;) {
        await heartbeat()
        const movers = run.queue.shift()
        if (movers) {
          // Replace: a natural-key table's movers, before the rest of it; the cursor stays (11.2 step 3).
          const result = await this.uploadBatch(ctx, marker, movers, zoneRecords, run, false)
          if (result) return result
          marker = { ...marker, ...waitTables() }
          continue
        }
        let rows = await this.nextUploadRows(marker, this.batchSize)
        if (rows.length === 0) break
        if (zoneRecords) {
          // Replace: before a natural-key table's first row, the records of its family that
          // this device lacks are deleted and its movers queued (11.2 step 3). The batch
          // stops short of it, so the tables before it are sent first.
          const i = rows.findIndex((r) => NATURAL_KEY_TABLES.has(r.table) && !run.prepared.has(r.table))
          if (i === 0) {
            const table = rows[0].table
            run.prepared.add(table)
            const stop = await this.sendReplaceDeletions(ctx, await this.lackedFamily(table, zoneRecords, run.kept), zoneRecords, heartbeat, run)
            if (stop) return stop
            run.queue.push(...(await this.moverBatches(table, zoneRecords, run)))
            continue
          }
          if (i > 0) rows = rows.slice(0, i)
        }
        const result = await this.uploadBatch(ctx, marker, rows, zoneRecords, run)
        if (result) return result
        const last = rows[rows.length - 1]
        marker = { ...marker, table: last.table, afterId: last.key, ...waitTables() }
      }

      if (marker0.mode === 'replace' && zoneRecords) {
        const stop = await this.replaceDeletions(ctx, zoneRecords, marker0.high, heartbeat, run)
        if (stop) return stop
      }

      await saveMeta({ ...meta, ready: 1, heartbeatAt: this.nowIso() })
      await this.finishUpload(ctx, marker)
      return { kind: 'uploaded' }
    } catch (err) {
      if (err instanceof UploadSlept) return this.runUpload(reruns)
      if (err instanceof ZoneChanged) {
        if (++reruns.count > REREADS || ++reruns.inARow > REREADS_IN_A_ROW) return this.recordError(ctx, 'batchFailed')
        return this.runUpload(reruns)
      }
      return this.handleError(ctx, err)
    }
  }

  /** Read the zone into `reruns.view`: the whole zone the first time, then what changed since (`fetched`). */
  private async lookAtZone(ctx: Ctx, reruns: Reruns): Promise<{ view: ZoneView; fetched: Awaited<ReturnType<SyncEngine['fetchAll']>> }> {
    let fetched: Awaited<ReturnType<SyncEngine['fetchAll']>>
    try {
      fetched = await this.fetchAll(ctx, ctx.zone, reruns.view?.token ?? null)
    } catch (err) {
      if (reruns.view && err instanceof SyncTransportError && err.code === 'changeTokenExpired') {
        reruns.view = null
        throw new ZoneChanged()
      }
      throw err
    }
    const view: ZoneView = { records: reruns.view?.records ?? new Map(), token: fetched.token }
    for (const rec of fetched.records) view.records.set(rec.name, rec)
    for (const name of fetched.deletions) view.records.delete(name)
    reruns.view = view
    return { view, fetched }
  }

  /**
   * Replace: before a request that deletes, look whether another device changed anything since the zone was read (#436).
   * CloudKit deletes a record whatever version it has, unlike a save, so a change made to it meanwhile, or a new row that
   * names it, would be lost. If so, another run decides again what stays, with the rules of one that had stopped (#413).
   * An answer that took long, because iOS suspended the app say, is asked for once more.
   */
  private async lookBeforeDeletion(ctx: Ctx, run: UploadRun, again = false): Promise<void> {
    if (!run.decides || run.looked) return
    const { records, deletions } = (await this.lookAtZone(ctx, run.reruns)).fetched
    const mine = new Map(
      (await this.db.all<{ table_name: string; row_id: string; change_tag: string }>('SELECT table_name, row_id, change_tag FROM sync_records WHERE deleted = 0')).map((r) => [recordName(r.table_name, r.row_id), r.change_tag])
    )
    if (records.some((r) => mine.get(r.name) !== r.changeTag) || deletions.some((name) => mine.has(name))) throw new ZoneChanged()
    if (!again && Math.abs(this.now().getTime() - this.fetchedAt) > FRESH_FETCH_MS) return this.lookBeforeDeletion(ctx, run, true)
    run.looked = true
  }

  /** The upload saved or deleted something: what it knows of the zone is older than that. */
  private noteSent(run: UploadRun): void {
    run.reruns.inARow = 0
    this.lookAgain(run)
  }

  /** A request went out since the last look, so the next deletion needs another one; not in a run that goes without. */
  private lookAgain(run: UploadRun): void {
    run.looked = run.reruns.inARow >= REREADS_BEFORE_DELETION
  }

  /**
   * Replace: the deletions an earlier run left to the ordinary push (11.2 step 4) are no person's, since this device
   * never had those rows. This run decides about them again, so they do not keep it from leaving one (#436).
   */
  private async forgetReplaceDeletions(ctx: Ctx, found: ReplaceZone, high: number): Promise<void> {
    await this.db.tx(async (t) => {
      await assertEpoch(t, ctx.epoch)
      await dropReplaceDeletions(t, found, high)
    })
  }

  /**
   * Save one batch of the upload, resending after conflicts; acknowledge it
   * and move the marker forward in one transaction. Returns a result when the
   * upload has to stop for now.
   */
  private async uploadBatch(
    ctx: Ctx,
    marker: UploadMarker,
    rows: readonly UploadRow[],
    zoneRecords: Map<string, RemoteRecord> | null,
    run: UploadRun,
    advance = true
  ): Promise<CycleResult | null> {
    const deviceId = await this.deviceId()
    const nowIso = this.nowIso()
    interface Up {
      name: string
      table: string
      id: string
      stamp: string
      fields: RowFields
      systemFields: string | null
      /** The records it references. */
      parents: string[]
      /** It holds a natural key. */
      holdsKey: boolean
      /** An override for a slot the zone does not have it in (newSlot). */
      newSlot: boolean
      /** The master an override names. */
      master: string | null
      /** The atomic group it goes in (Replace: movers that take each other's keys). */
      group?: string
    }
    const held: NotUploaded[] = []
    /** Rows that wait for a held-back row (8.1 steps 3 and 6). */
    const waiting: NotUploaded[] = []
    /** Rows of this batch that will not be saved (held back or waiting) and are not in the zone. */
    const dropped = new Set<string>()
    // A row that is not saved: a child of it waits if it is not in the zone; if it is
    // (Replace) and holds a natural key there, the rest of its table waits too, as
    // the zone's version may hold the key another row takes (8.1 step 3).
    // A series master or an override never holds an events key (CHECK events_meal_single), so one keeps no meal's
    // event back.
    const drop = (name: string, table: string) => {
      if (seriesRows.get(name) === 'master') mastersLeft.add(name)
      if (!zoneRecords?.has(name)) dropped.add(name)
      else if (NATURAL_KEY_TABLES.has(table) && !seriesRows.has(name)) run.keysWait.add(table)
    }
    /** The rows of this batch taken to be sent, or sent; one that is held back or waits after all leaves it. */
    const pendingNames = new Set<string>()
    /** The series masters and the overrides of this batch. */
    const seriesRows = new Map<string, 'master' | 'override'>()
    /** The series of this batch that end, with what mastersAwaited compares, read when needed. */
    const ending = new Map<string, EndingSeries>()
    for (const { table, row } of rows) {
      if (table !== 'events') continue
      const name = recordName(table, String(row.id))
      if (row.recurrence_parent_id !== null) seriesRows.set(name, 'override')
      else if (row.recurrence_rule !== null) {
        seriesRows.set(name, 'master')
        if (seriesEnds(String(row.recurrence_rule))) ending.set(name, { rule: String(row.recurrence_rule), start: String(row.start_time) })
      }
    }
    // Replace: the series masters in the zone whose save this upload left to the push (or that were edited since). An
    // override of one that is for another slot than in the zone waits with it: the series in the zone does not have
    // that slot, so other devices would show its day twice. Any other override goes, so its edits do not wait for a
    // series that cannot go.
    const mastersLeft = zoneRecords && [...seriesRows.values()].includes('override') ? await this.mastersLeft(marker.high) : new Set<string>()
    // Replace only: during a first upload no other device has the household, so an end sent alone takes nothing off any
    // of them, and one new series that cannot go would keep every series that ends before it out of iCloud.
    const newMasters = zoneRecords && ending.size > 0 ? await this.newMasters(zoneRecords) : []
    /** The series that end here and are in the zone, when a series that is not may have to wait. */
    const endingInZone = zoneRecords && newMasters.length > 0 && [...ending.keys()].some((n) => !zoneRecords.has(n)) ? await this.endingInZone(zoneRecords) : []
    /**
     * Replace: the series masters a series that ends waits for (8.1 step 3, #317, #346): those not in the cloud, and
     * not sent ahead of it in this batch, one of which may be the new master of the split that ended it. A split's new
     * series starts after the old one.
     *  - The zone shows what the push cannot see, whether the end of a series there is new: if so it waits for every
     *    such master that starts after it, wherever later edits moved the two; if not, it goes.
     *  - A series that is not in the zone is on no other device, so its end takes nothing off them. It waits only as a
     *    link of a chain of splits, for the masters that start after its end: when a series in the zone has a new end
     *    before it starts, and so waits itself, other devices would show the days of both.
     * Read from the database and the zone, not from what this run held back, so a resumed upload finds the same, and
     * so is a master made or edited while the upload runs.
     */
    const mastersAwaited = (name: string): string[] => {
      const s = ending.get(name)
      const later = s ? newMasters.filter((n) => n.start > s.start && !pendingNames.has(n.name)) : []
      // The end, slow to read for some COUNT rules, is read only once there is a master to compare it with.
      if (!s || later.length === 0) return []
      const r = zoneRecords?.get(name)
      if (r) {
        s.endsSooner ??= this.endsSooner(s, r)
        return s.endsSooner ? later.map((n) => n.name) : []
      }
      if (s.bound === undefined) s.bound = seriesEndBound(s.rule, s.start)
      const { bound } = s
      const after = later.filter((n) => bound === null || n.start > bound)
      const linked = endingInZone.some((e) => {
        if (after.length === 0 || e.start >= s.start || !(e.endsSooner ??= this.endsSooner(e, e.zone))) return false
        if (e.bound === undefined) e.bound = seriesEndBound(e.rule, e.start)
        return e.bound === null || e.bound < s.start
      })
      return linked ? after.map((n) => n.name) : []
    }
    // A parent is in the cloud when it is saved with this batch, was saved by an
    // earlier one (sync_records, read once per run), or (Replace) is in the zone,
    // which keeps every record of a row this device has.
    const parentOk = async (p: string) => {
      if (dropped.has(p)) return false
      if (pendingNames.has(p) || zoneRecords?.has(p)) return true
      let live = run.live.get(p)
      if (live === undefined) {
        live = await this.isLive(p)
        run.live.set(p, live)
      }
      return live
    }
    const waits = (up: { name: string; table: string; parents: readonly string[]; holdsKey: boolean; newSlot: boolean }) =>
      (up.holdsKey && run.keysWait.has(up.table)) || up.parents.some((p) => dropped.has(p) || (up.newSlot && mastersLeft.has(p))) || mastersAwaited(up.name).length > 0
    let pending: Up[] = []
    // The parents this batch references, read in one go (each record once per run).
    const parentsByRow = new Map<BackupRow, string[]>()
    for (const { table, row } of rows) parentsByRow.set(row, await this.parentsOf(table, row))
    await this.readLive(
      [...parentsByRow.values()].flat().filter((p) => !zoneRecords?.has(p)),
      run.live
    )
    for (const { table, row, group, wait } of rows) {
      const name = recordName(table, String(row.id))
      // Sent (or held back, or left waiting) by its table's movers part in this run, or sent before an edit moved it on.
      if (advance && run.handled.has(name)) continue
      const r = zoneRecords?.get(name)
      if (wait) {
        waiting.push({ name, table, id: String(row.id), zone: r })
        drop(name, table)
        continue
      }
      let stamp: string
      if (zoneRecords) {
        // Replace overwrites: the stamp outranks the record in the zone (11.2 step 3). A merge sends the row with its own
        // time, so a later edit that another device could not send yet still wins (#432).
        const rStamp = r && isStamp(r.fields.stamp) ? (r.fields.stamp as string) : null
        stamp = marker.how === 'merge' ? nextStamp(row.updated_at, rStamp, deviceId) : makeStamp(rStamp ? maxIso(nowIso, addMs(stampTime(rStamp), 1)) : nowIso, deviceId)
      } else {
        const known = await this.db.get<{ stamp: string }>('SELECT stamp FROM sync_records WHERE table_name = ? AND row_id = ?', [
          table,
          String(row.id),
        ])
        stamp = nextStamp(row.updated_at, known?.stamp, deviceId)
      }
      const fields = encodeRow(table, row, stamp, this.codec)
      const reason = holdBackReason(name, fields)
      if (reason) {
        held.push({ name, table, id: String(row.id), code: reason, zone: r })
        drop(name, table)
        continue
      }
      const parents = parentsByRow.get(row)!
      const nk = NATURAL_KEYS.find((k) => k.table === table)
      const holdsKey = !!nk && nk.columns.every((c) => row[c] !== null && row[c] !== undefined)
      const master = seriesRows.get(name) === 'override' ? recordName('events', String(row.recurrence_parent_id)) : null
      const newSlot = master !== null && this.newSlot(row, r)
      let ok = !waits({ name, table, parents, holdsKey, newSlot })
      for (const p of parents) if (ok && !(await parentOk(p))) ok = false
      if (!ok) {
        waiting.push({ name, table, id: String(row.id), zone: r })
        drop(name, table)
        continue
      }
      pending.push({ name, table, id: String(row.id), stamp, fields, systemFields: r?.systemFields ?? null, parents, holdsKey, newSlot, master, ...(group ? { group } : {}) })
      pendingNames.add(name)
    }
    // A row of a table whose keys wait, held back after rows of it were taken into this batch.
    pending = pending.filter((up) => {
      if (!waits(up)) return true
      waiting.push({ name: up.name, table: up.table, id: up.id, zone: zoneRecords?.get(up.name) })
      pendingNames.delete(up.name)
      drop(up.name, up.table)
      return false
    })

    const done: { up: Up; changeTag: string; systemFields: string }[] = []
    /** What other devices wrote meanwhile. */
    const seen: RemoteRecord[] = []
    for (let attempt = 0; pending.length > 0; attempt++) {
      if (attempt >= 3) return this.recordError(ctx, 'batchFailed')
      await this.guard(ctx)
      await this.noteInflight(ctx, pending)
      // What an earlier half saved before a later one threw is not recorded here: the next
      // run sends it again and takes it as this device's own save (8.3 rule 2).
      const res = await this.sendAtomic(
        ctx,
        pending.map((u) => ({ kind: 'save', name: u.name, fields: u.fields, systemFields: u.systemFields, ...(u.group ? { group: u.group } : {}) }) as BatchOp),
        pending.map((u) => ({ name: u.name, stamp: u.stamp }))
      )
      const byName = new Map(pending.map((u) => [u.name, u]))
      for (const s of res.saved) {
        const up = byName.get(s.name)
        if (up) done.push({ up, changeTag: s.changeTag, systemFields: s.systemFields })
      }
      if (res.ok) break
      const savedNames = new Set(res.saved.map((s) => s.name))
      const next: Up[] = []
      let decideAgain = false
      for (const up of pending) {
        if (savedNames.has(up.name)) continue
        const conflict = res.conflicts.find((c) => c.name === up.name)
        const failed = res.failed.find((f) => f.name === up.name)
        if (conflict && isNewerShape(conflict.server, this.codec)) {
          // Never overwrite a newer build's record (8.7): keep what saved, pause until an app update.
          await this.ackUpload(ctx, null, done, held, [])
          return this.recordError(ctx, 'newer_shape', undefined, 'newer_shape')
        }
        if (conflict) {
          const rStamp = conflict.server.fields.stamp
          if (rStamp === up.stamp) {
            // This device's own save whose acknowledgement was lost (8.3 rule 2).
            done.push({ up, changeTag: conflict.server.changeTag, systemFields: conflict.server.systemFields })
            continue
          }
          if (run.decides) {
            decideAgain = true
            continue
          }
          // Someone wrote meanwhile: take the server's system fields and outrank its stamp.
          seen.push(conflict.server)
          const time = isStamp(rStamp) ? maxIso(this.nowIso(), addMs(stampTime(rStamp as string), 1)) : this.nowIso()
          const stamp = makeStamp(maxIso(time, stampTime(up.stamp)), deviceId)
          const row = JSON.parse(up.fields.data) as Record<string, unknown>
          next.push({ ...up, stamp, fields: encodeRow(up.table, row, stamp, this.codec), systemFields: conflict.server.systemFields })
        } else if (run.decides && (up.table === 'pantry_items' || up.table === 'meals') && res.gone.includes(up.name)) {
          // Its amount may be in another item now, and its day another dinner's (8.5).
          decideAgain = true
        } else if (res.gone.includes(up.name)) {
          run.broughtBack.add(up.name)
          next.push({ ...up, systemFields: null })
        } else if (failed && PERMANENT_RECORD_CODES.has(failed.code)) {
          held.push({ name: up.name, table: up.table, id: up.id, code: failed.code, zone: zoneRecords?.get(up.name) })
          pendingNames.delete(up.name)
          drop(up.name, up.table)
        } else if (failed) {
          // Keep what saved; the marker stays, so the next run sends the rest of this batch again.
          await this.ackUpload(ctx, null, done, held, [])
          return this.recordError(ctx, failed.code, failed.retryAfterSeconds)
        } else {
          next.push(up) // batchRequestFailed: sent again
        }
      }
      if (decideAgain) {
        // Keep what saved; the marker stays, so the next run goes through the rest of this batch again.
        await this.ackUpload(ctx, null, done, held, [])
        throw new ZoneChanged()
      }
      // What depends on a row held back just now waits with it (in batch order, parents first).
      pending = []
      for (const up of next) {
        if (waits(up)) {
          waiting.push({ name: up.name, table: up.table, id: up.id, zone: zoneRecords?.get(up.name) })
          pendingNames.delete(up.name)
          drop(up.name, up.table)
        } else pending.push(up)
      }
    }
    if (done.length > 0) this.noteSent(run)
    for (const { up } of done) {
      run.live.set(up.name, true)
      if (up.table === 'events') run.handled.add(up.name)
    }
    // The waits the push remembers (kv sync.seriesWaits, #342), from now on: an edit of either series before the first
    // push would otherwise hide them. A series held back itself, or waiting for another reason, is compared all the
    // same.
    const seriesWaits: Record<string, string[]> = {}
    for (const { name } of [...held, ...waiting]) {
      const masters = mastersAwaited(name)
      if (masters.length > 0) seriesWaits[name] = masters.sort()
    }
    const last = rows[rows.length - 1]
    const waitTables = run.keysWait.size > 0 ? { waitTables: [...run.keysWait] } : {}
    const nextMarker: UploadMarker = advance ? { ...marker, table: last.table, afterId: last.key, ...waitTables } : { ...marker, ...waitTables }
    if (zoneRecords) {
      const notSaved = new Map([...held, ...waiting].map((n) => [n.name, n]))
      const saved = new Set(done.map((x) => x.up.name))
      // In the batch's order, parents first.
      for (const { table, row } of rows) {
        const name = recordName(table, String(row.id))
        const n = notSaved.get(name)
        // Decided with its table's movers, in a batch before.
        if (!n && !saved.has(name)) continue
        if (await this.leftApart(table, row, n, run)) run.left.add(name)
        else run.left.delete(name)
      }
    }
    await this.ackUpload(ctx, nextMarker, done, held, waiting, seriesWaits, run.left, seen)
    return null
  }

  /**
   * Whether a series that ends here can have occurrences after that end in its zone record `rec` (Replace): saving it
   * takes them off the other devices. An end that cannot be read counts as one that does, unless it is the same.
   */
  private endsSooner(here: { rule: string; start: string }, rec: RemoteRecord): boolean {
    const row = this.zoneRow(rec)
    if (!row) return true
    if (typeof row.recurrence_rule !== 'string') return false
    const there = { rule: row.recurrence_rule, start: String(row.start_time) }
    if (there.rule === here.rule && there.start === here.start) return false
    const theirs = seriesEndBound(there.rule, there.start)
    const ours = seriesEndBound(here.rule, here.start)
    return theirs === null || ours === null || theirs > ours
  }

  /** Whether the zone does not have an override for the slot it has here: no record of it, or one of another series or original start. */
  private newSlot(row: BackupRow, rec: RemoteRecord | undefined): boolean {
    const there = rec ? this.zoneRow(rec) : null
    return !there || there.recurrence_parent_id !== row.recurrence_parent_id || there.original_start !== row.original_start
  }

  /** Replace: the series masters on this device that are not in the cloud: no live sync_records entry, no record in the zone. */
  private async newMasters(zoneRecords: ReadonlyMap<string, RemoteRecord>): Promise<{ name: string; start: string }[]> {
    const rows = await this.db.all<{ id: string; start_time: string }>(
      `SELECT e.id, e.start_time FROM events e
        WHERE e.recurrence_rule IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM sync_records r WHERE r.table_name = 'events' AND r.row_id = e.id AND r.deleted = 0)`
    )
    return rows.map((r) => ({ name: recordName('events', r.id), start: r.start_time })).filter((m) => !zoneRecords.has(m.name))
  }

  /** Replace: the series on this device that end and have a record in the zone, with that record. */
  private async endingInZone(zoneRecords: ReadonlyMap<string, RemoteRecord>): Promise<(EndingSeries & { zone: RemoteRecord })[]> {
    const rows = await this.db.all<{ id: string; start_time: string; recurrence_rule: string }>(
      'SELECT id, start_time, recurrence_rule FROM events WHERE recurrence_rule IS NOT NULL'
    )
    return rows.flatMap((r) => {
      const zone = zoneRecords.get(recordName('events', r.id))
      return zone && seriesEnds(r.recurrence_rule) ? [{ rule: r.recurrence_rule, start: r.start_time, zone }] : []
    })
  }

  /**
   * Replace: the series masters with a log entry above the upload's `high`: held back, waiting, or edited since it
   * started (as in replaceDeletions). Read from the log, so a resumed upload finds the same.
   */
  private async mastersLeft(high: number): Promise<Set<string>> {
    const rows = await this.db.all<{ id: string }>(
      `SELECT DISTINCT e.id FROM change_log c JOIN events e ON e.id = c.row_id
        WHERE c.seq > ? AND c.table_name = 'events' AND e.recurrence_rule IS NOT NULL`,
      [high]
    )
    return new Set(rows.map((r) => recordName('events', r.id)))
  }

  /**
   * Record what an upload batch saved, held back and left waiting for a held-back
   * row (a parent, or a split's new master: `seriesWaits`), and move the marker
   * forward (null: leave it; the next run walks the batch again).
   */
  private async ackUpload(
    ctx: Ctx,
    marker: UploadMarker | null,
    done: readonly { up: { table: string; id: string; name: string; stamp: string; master: string | null; fields: RowFields }; changeTag: string; systemFields: string }[],
    held: readonly NotUploaded[],
    waiting: readonly NotUploaded[],
    seriesWaits: Readonly<Record<string, string[]>> = {},
    left?: ReadonlySet<string>,
    seen: readonly RemoteRecord[] = []
  ): Promise<void> {
    await this.db.tx(async (t) => {
      await assertEpoch(t, ctx.epoch)
      for (const d of done) {
        await t.run(
          `INSERT INTO sync_records (table_name, row_id, change_tag, system_fields, stamp, deleted, deleted_at)
           VALUES (?, ?, ?, ?, ?, 0, NULL)
           ON CONFLICT (table_name, row_id) DO UPDATE SET change_tag = excluded.change_tag,
             system_fields = excluded.system_fields, stamp = excluded.stamp, deleted = 0, deleted_at = NULL`,
          [d.up.table, d.up.id, d.changeTag, d.systemFields, d.up.stamp]
        )
      }
      await clearInflight(t, done.map((d) => d.up.name))
      const pantry = done.flatMap((d) => (d.up.table === 'pantry_items' ? [d.up.id] : []))
      if (pantry.length > 0) await kvWriteJson(t, KV_KEYS.uploadedPantry, [...new Set([...((await kvReadJson<string[]>(t, KV_KEYS.uploadedPantry)) ?? []), ...pantry])])
      await noteOverrideMasters(t, new Map([...this.overrideVersions(seen), ...done.flatMap(({ up }) => (up.table === 'events' ? [[up.name, up.master] as const] : []))]))
      // A series that could not be sent is merged against the version that stays in the zone.
      const stays = [...held, ...waiting].flatMap((n) => (n.table === 'events' && n.zone ? [[n.id, seriesVersion(this.zoneRow(n.zone))] as const] : []))
      await noteSeriesBase(t, new Map([...this.savedSeries(done.flatMap(({ up }) => (up.table === 'events' ? [{ id: up.id, fields: up.fields }] : []))), ...stays]), true)
      // Replace: the entry of a row not sent that nobody here edited since it was chosen is no person's (#436).
      const upload = held.length + waiting.length > 0 ? await readUploadMarker(t) : null
      const replaceHeld = upload?.mode === 'replace' ? await this.replaceHeld(t) : {}
      const last = new Map(
        (upload?.mode === 'replace'
          ? await t.all<{ table_name: string; row_id: string; seq: number }>('SELECT table_name, row_id, max(seq) AS seq FROM change_log WHERE seq > ? GROUP BY table_name, row_id', [upload.high])
          : []
        ).map((r) => [recordName(r.table_name, r.row_id), r.seq])
      )
      const noteEntry = async (name: string) => {
        if ((last.get(name) ?? 0) <= (replaceHeld[name] ?? 0)) replaceHeld[name] = await this.maxSeq(t)
      }
      if (held.length > 0) {
        // A held-back row keeps a log entry above the upload's high-water mark,
        // so the ordinary push tries it again after its next edit or an app update.
        const hb = await readHeldBack(t)
        for (const h of held) {
          await t.run(`INSERT INTO change_log (table_name, row_id, op) VALUES (?, ?, 'U')`, [h.table, h.id])
          const seq = await this.maxSeq(t)
          hb[h.name] = { seq, code: h.code ?? 'held', build: this.build }
          await noteEntry(h.name)
        }
        await kvWriteJson(t, KV_KEYS.syncHeldBack, hb)
      }
      // A row waiting for a held-back row keeps a log entry the same way, without
      // a sync.heldBack entry: the ordinary push sends it once that row is sent.
      for (const w of waiting) {
        await t.run(`INSERT INTO change_log (table_name, row_id, op) VALUES (?, ?, 'U')`, [w.table, w.id])
        await noteEntry(w.name)
      }
      if (upload?.mode === 'replace') await kvWriteJson(t, KV_KEYS.syncReplaceHeld, replaceHeld)
      // Replace: a record that stays in the zone is what this device knows of the row
      // in the cloud. The push then sees it there, and overwrites it without a conflict.
      for (const n of [...held, ...waiting]) {
        if (!n.zone) continue
        await t.run(
          `INSERT INTO sync_records (table_name, row_id, change_tag, system_fields, stamp, deleted, deleted_at)
           VALUES (?, ?, ?, ?, ?, 0, NULL)
           ON CONFLICT (table_name, row_id) DO UPDATE SET change_tag = excluded.change_tag,
             system_fields = excluded.system_fields, stamp = excluded.stamp, deleted = 0, deleted_at = NULL`,
          [n.table, n.id, n.zone.changeTag, n.zone.systemFields, isStamp(n.zone.fields.stamp) ? n.zone.fields.stamp : makeStamp(EPOCH_ISO, 'unknown')]
        )
      }
      if (Object.keys(seriesWaits).length > 0) {
        const before = (await kvReadJson<Record<string, string[]>>(t, KV_KEYS.syncSeriesWaits)) ?? {}
        await kvWriteJson(t, KV_KEYS.syncSeriesWaits, { ...before, ...seriesWaits })
      }
      if (left) await writeReplaceLeft(t, left)
      if (marker) await kvWriteJson(t, KV_KEYS.syncUpload, marker)
    })
  }

  /** Per row, the last log entry that this Replace wrote because it could not send it (sync.replaceHeld, #436). */
  private async replaceHeld(d: Driver): Promise<Record<string, number>> {
    return (await kvReadJson<Record<string, number>>(d, KV_KEYS.syncReplaceHeld)) ?? {}
  }

  /**
   * Replace: whether iCloud lacks a row this device has, or has it as an orphan, which others delete (8.4, #411).
   * `n` when the row was not saved:
   *  - it is not in the zone;
   *  - or the row it goes with was deleted since the zone was fetched, most likely with this one, and this run brought
   *    only that one back.
   * Saved or not: the row it goes with is such a row itself.
   */
  private async leftApart(table: string, row: BackupRow, n: NotUploaded | undefined, run: UploadRun): Promise<boolean> {
    if (n && !n.zone) return true
    const inZone = n?.zone ? (this.zoneRow(n.zone) ?? row) : row
    return (await this.cascadeParents(table, inZone)).some((p) => run.left.has(p) || (!!n && run.broughtBack.has(p)))
  }

  private async hasRow(table: string, id: string): Promise<boolean> {
    return isSyncTable(table) && !!(await this.db.get(`SELECT 1 AS x FROM "${table}" WHERE id = ?`, [id]))
  }

  /** The Row records of the synced set in `zoneRecords` whose rows this device does not have, children first. */
  private async lackedRecords(
    zoneRecords: Map<string, RemoteRecord>,
    want: (table: string, name: string) => boolean
  ): Promise<{ name: string; table: string; id: string }[]> {
    const names: { name: string; table: string; id: string }[] = []
    for (const name of zoneRecords.keys()) {
      const p = parseRecordName(name)
      if (!p || !isSyncTable(p.table) || !want(p.table, name)) continue
      if (!(await this.db.get(`SELECT 1 AS x FROM "${p.table}" WHERE id = ?`, [p.rowId]))) names.push({ name, table: p.table, id: p.rowId })
    }
    return names.sort((a, b) => tableOrder(b.table) - tableOrder(a.table) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  }

  /**
   * Replace, step 3 part 1 (#285): the records of a natural-key table's family
   * (8.1 step 2) that this device does not have, deleted before the table's first
   * save, so no record of a row it lacks holds a key that a row here takes. An
   * events record that a record of a row this device has names as its master waits
   * for step 4, with the masters above it: that row is an override whose save may
   * yet be held back.
   */
  private async lackedFamily(table: string, zoneRecords: Map<string, RemoteRecord>, kept: ReadonlySet<string>): Promise<{ name: string; table: string; id: string }[]> {
    const family = new Set([table, ...(CASCADE_CHILDREN[table] ?? [])])
    const masters = new Set<string>()
    if (family.has('events')) {
      for (const [name, rec] of zoneRecords) {
        const p = parseRecordName(name)
        if (p?.table !== 'events') continue
        const parent = this.zoneRow(rec)?.recurrence_parent_id
        if (parent === null || parent === undefined) continue
        if (!(await this.db.get('SELECT 1 AS x FROM events WHERE id = ?', [p.rowId]))) continue
        // And the masters above that one, whose deletion would take it along (keptMasters).
        for (let m: unknown = parent; m !== null && m !== undefined && !masters.has(recordName('events', String(m))); ) {
          const above = recordName('events', String(m))
          masters.add(above)
          const rec = zoneRecords.get(above)
          m = rec ? this.zoneRow(rec)?.recurrence_parent_id : null
        }
      }
    }
    return this.lackedRecords(zoneRecords, (t, name) => family.has(t) && !masters.has(name) && !kept.has(name))
  }

  /** A zone record's row as this build reads it, or null. */
  private zoneRow(rec: RemoteRecord): Record<string, unknown> | null {
    const decoded = readRowRecord(rec)
    if ('error' in decoded || typeof decoded.data !== 'object' || decoded.data === null || Array.isArray(decoded.data)) return null
    try {
      return upgradeRow(decoded.table, decoded.data as Record<string, unknown>, decoded.shape, this.codec)
    } catch {
      return null
    }
  }

  /**
   * Replace, step 3 part 2 (#285): a natural-key table's movers, the rows whose
   * record in the zone holds another key than the row here, in batches. A mover
   * whose old key another mover takes goes no later than that one (dependencies
   * first), and movers that take each other's keys (a swap, a rotation) share an
   * atomic group, which neither these batches nor a halving split.
   */
  private async moverBatches(table: string, zoneRecords: Map<string, RemoteRecord>, run: UploadRun): Promise<UploadRow[][]> {
    const nk = NATURAL_KEYS.find((k) => k.table === table)
    if (!nk) return []
    // The key as a receiving device sees it: pantry name keys are computed from the name (8.5).
    const keyOf = (row: Record<string, unknown>): string | null => {
      const values = nk.columns.map((c) => (table === 'pantry_items' && c === 'name_key' ? (typeof row.name === 'string' ? pantryNameKey(row.name) : null) : row[c]))
      return values.some((v) => v === null || v === undefined) ? null : JSON.stringify(values)
    }
    const zoneKeys = new Map<string, string>()
    const holders = new Map<string, string[]>()
    for (const [name, rec] of zoneRecords) {
      if (parseRecordName(name)?.table !== table) continue
      const row = this.zoneRow(rec)
      const key = row ? keyOf(row) : null
      if (key === null) continue
      zoneKeys.set(name, key)
      holders.set(key, [...(holders.get(key) ?? []), name])
    }
    const movers = new Map<string, { up: UploadRow; key: string | null }>()
    for (const r of await this.db.all<BackupRow & { _k: string }>(`SELECT *, ${uploadKey(table)} AS _k FROM "${table}" ORDER BY _k`)) {
      const { _k, ...row } = r
      const name = recordName(table, String(row.id))
      const key = keyOf(row)
      if (zoneKeys.has(name) && zoneKeys.get(name) !== key && !run.settled.has(name)) movers.set(name, { up: { table, row: row as BackupRow, key: _k }, key })
    }
    if (movers.size === 0) return []
    // A mover depends on the movers whose old key it takes. Strongly connected
    // components come out dependencies first (Tarjan, iterative: a chain of moves
    // can be as long as the table).
    const deps = (name: string) => {
      const key = movers.get(name)!.key
      return key === null ? [] : (holders.get(key) ?? []).filter((h) => h !== name && movers.has(h))
    }
    const components = stronglyConnected([...movers.keys()], deps)
    const batches: UploadRow[][] = []
    let current: UploadRow[] = []
    for (const component of components) {
      // Movers that take each other's keys go in one atomic batch, larger than a batch if
      // need be. A cycle larger than one request cannot: its rows wait like a held-back
      // row's (the rest of the table's key-holding rows with them), and the ordinary
      // push sends them later.
      const wait = component.length > this.maxGroup
      if (!wait && current.length > 0 && current.length + component.length > this.batchSize) {
        batches.push(current)
        current = []
      }
      const group = component.length > 1 && !wait ? `keys:${component[0]}` : undefined
      for (const name of component) {
        current.push({ ...movers.get(name)!.up, ...(group ? { group } : {}), ...(wait ? { wait } : {}) })
        run.handled.add(name)
      }
    }
    if (current.length > 0) batches.push(current)
    return batches
  }

  /**
   * Delete records of the zone (Replace) in atomic batches, in the order given,
   * with tombstones; they leave `zoneRecords`. The upload's heartbeat runs between
   * batches, so a long run of them does not look like a stopped upload (7.2 step 4).
   *
   * A deletion CloudKit refuses for good (#290) does not stop the upload: it gets a
   * log entry 'D' for the ordinary push, which applies its refused-deletion rules to
   * it (8.1 step 3), and so do the deletions of the records it references that this
   * run would delete, which must not go before it. While such a record stays in the
   * zone, it may hold a natural key: the key-holding rows of its natural-key table,
   * or of the one whose cascade family it is in, wait (8.1 step 3).
   */
  private async sendReplaceDeletions(
    ctx: Ctx,
    names: readonly { name: string; table: string; id: string }[],
    zoneRecords: Map<string, RemoteRecord>,
    heartbeat: () => Promise<boolean>,
    run: UploadRun
  ): Promise<CycleResult | null> {
    let queue = names.filter((n) => !run.deferred.has(n.name))
    while (queue.length > 0) {
      const batch = queue.slice(0, this.batchSize)
      if (await heartbeat()) this.lookAgain(run)
      await this.lookBeforeDeletion(ctx, run)
      await this.guard(ctx)
      const res = await this.transport.modifyAtomic(
        ctx.zone,
        batch.map((n) => ({ kind: 'delete', name: n.name }) as BatchOp)
      )
      const deleted = new Set(res.deleted)
      await this.db.tx(async (t) => {
        await assertEpoch(t, ctx.epoch)
        const now = this.nowIso()
        for (const n of batch) {
          if (!deleted.has(n.name)) continue
          await t.run(
            `INSERT INTO sync_records (table_name, row_id, change_tag, system_fields, stamp, deleted, deleted_at)
             VALUES (?, ?, NULL, NULL, ?, 1, ?)
             ON CONFLICT (table_name, row_id) DO UPDATE SET change_tag = NULL, system_fields = NULL, deleted = 1, deleted_at = excluded.deleted_at`,
            [n.table, n.id, makeStamp(now, await this.deviceId()), now]
          )
        }
      })
      for (const n of batch) if (deleted.has(n.name)) zoneRecords.delete(n.name)
      if (deleted.size > 0) this.noteSent(run)
      if (!res.ok) {
        const refused = res.failed.filter((f) => PERMANENT_RECORD_CODES.has(f.code))
        if (refused.length === 0 || refused.length < res.failed.length) {
          const f = res.failed.find((x) => !PERMANENT_RECORD_CODES.has(x.code)) ?? res.failed[0]
          return this.recordError(ctx, f?.code ?? 'batchFailed', f?.retryAfterSeconds)
        }
        await this.deferReplaceDeletions(ctx, refused.map((f) => f.name), names, zoneRecords, run)
        this.lookAgain(run)
      }
      queue = queue.filter((n) => !deleted.has(n.name) && !run.deferred.has(n.name))
    }
    return null
  }

  /**
   * The deletions CloudKit refused for good go to the ordinary push (#290), and so
   * do those this run would make of the records they reference (in the zone, not
   * here), transitively, children first.
   */
  private async deferReplaceDeletions(
    ctx: Ctx,
    refused: readonly string[],
    names: readonly { name: string; table: string; id: string }[],
    zoneRecords: Map<string, RemoteRecord>,
    run: UploadRun
  ): Promise<void> {
    const deleting = new Map(names.map((n) => [n.name, n]))
    const out: { name: string; table: string; id: string }[] = []
    const add = (name: string) => {
      const n = deleting.get(name) ?? (() => {
        const p = parseRecordName(name)
        return p ? { name, table: p.table, id: p.rowId } : undefined
      })()
      if (!n || run.deferred.has(name) || run.kept.has(name)) return
      run.deferred.add(name)
      out.push(n)
    }
    for (const name of refused) add(name)
    // Their parents after them (children first), to a fixpoint.
    for (let i = 0; i < out.length; i++) {
      const rec = zoneRecords.get(out[i].name)
      const row = rec ? this.zoneRow(rec) : null
      if (!row) continue
      for (const p of await this.parentsOf(out[i].table, row as BackupRow)) {
        // A parent this run would delete (it is in the zone and not here), in this part or in step 4.
        const pp = parseRecordName(p)
        if (pp && zoneRecords.has(p) && !(await this.db.get(`SELECT 1 AS x FROM "${pp.table}" WHERE id = ?`, [pp.rowId]))) add(p)
      }
    }
    for (const n of out) {
      for (const nk of NATURAL_KEY_TABLES) if (nk === n.table || (CASCADE_CHILDREN[nk] ?? []).includes(n.table)) run.keysWait.add(nk)
    }
    await this.db.tx(async (t) => {
      await assertEpoch(t, ctx.epoch)
      for (const n of out) await t.run(`INSERT INTO change_log (table_name, row_id, op) VALUES (?, ?, 'D')`, [n.table, n.id])
    })
  }

  /**
   * Replace, step 4: delete every Row record of the synced set that the zone
   * has and this device does not, children first, except those keptRecords found. A record of any other table
   * (albums and media until phase 5, or a table of a newer build) is never
   * deleted: this build cannot tell whether this device would have it.
   *
   * What a row held back or left waiting during the Replace may still reference
   * in the zone is not deleted here (#285): the deletions that 8.1 step 3 keeps
   * waiting for such a row in the cloud get a log entry 'D' instead, which the
   * ordinary push sends once nothing keeps it waiting. The rows that count are
   * those with a log entry above the upload's `high` and a live sync_records
   * entry (held back, waiting, or edited during the Replace).
   */
  private async replaceDeletions(
    ctx: Ctx,
    zoneRecords: Map<string, RemoteRecord>,
    high: number,
    heartbeat: () => Promise<boolean>,
    run: UploadRun
  ): Promise<CycleResult | null> {
    // Kept records this device lacks (albums and media of a Replace started before phase 5) are in the zone before
    // this run's token, so the pull after it would never bring them: it fetches the whole zone again (a reconcile).
    if (run.keepTables.size > 0 && (await this.lackedRecords(zoneRecords, (table) => run.keepTables.has(table))).length > 0) {
      await this.db.tx(async (t) => {
        await assertEpoch(t, ctx.epoch)
        await kvWriteJson(t, KV_KEYS.syncTokens, { ...(await readTokens(t)), zone: null })
      })
    }
    const names = await this.lackedRecords(zoneRecords, (table, name) => !run.deferred.has(name) && !run.keepTables.has(table) && !run.kept.has(name))
    // Those that CloudKit refused go to the ordinary push, which does not look: so also with nothing else to delete.
    if (names.length === 0 && run.deferred.size === 0) return null
    await this.lookBeforeDeletion(ctx, run)
    if (names.length === 0) return null
    const notSentInCloud = new Set(
      (
        await this.db.all<{ table_name: string }>(
          `SELECT DISTINCT c.table_name FROM change_log c
             JOIN sync_records r ON r.table_name = c.table_name AND r.row_id = c.row_id AND r.deleted = 0
            WHERE c.seq > ?`,
          [high]
        )
      )
        .map((r) => r.table_name)
        .filter((t) => isSyncTable(t))
    )
    // The masters that the zone's versions of the events records among them name wait too (#405), and every events
    // deletion when such a version cannot be read.
    const eventsNotSent = notSentInCloud.has('events')
      ? (
          await this.db.all<{ row_id: string }>(
            `SELECT DISTINCT c.row_id FROM change_log c
               JOIN sync_records r ON r.table_name = c.table_name AND r.row_id = c.row_id AND r.deleted = 0
              WHERE c.seq > ? AND c.table_name = 'events'`,
            [high]
          )
        ).map((r) => recordName('events', r.row_id))
      : []
    const masters = await readOverrideMasters(this.db)
    const keptMasters = this.keptMasters(eventsNotSent, masters ?? {})
    // Here no entry does mean no master: this run wrote them from the zone it fetched, and the row may be any event.
    const masterUnknown = (eventsNotSent.length > 0 && !masters) || keptMasters.has('')
    const keep = notSentInCloud.size > 0 ? await this.keptDeletionTables(notSentInCloud, new Set(names.map((n) => n.table)), masterUnknown) : new Set<string>()
    const waits = (n: { name: string; table: string }) => keep.has(n.table) || keptMasters.has(n.name)
    const later = names.filter(waits)
    if (later.length > 0) {
      await this.db.tx(async (t) => {
        await assertEpoch(t, ctx.epoch)
        for (const n of later) await t.run(`INSERT INTO change_log (table_name, row_id, op) VALUES (?, ?, 'D')`, [n.table, n.id])
      })
    }
    return this.sendReplaceDeletions(
      ctx,
      names.filter((n) => !waits(n)),
      zoneRecords,
      heartbeat,
      run
    )
  }

  /** The end of the upload: drop the synced tables' log entries up to its high-water mark and the marker. */
  private async finishUpload(ctx: Ctx, marker: UploadMarker): Promise<void> {
    await this.db.tx(async (t) => {
      await assertEpoch(t, ctx.epoch)
      await t.run(`DELETE FROM change_log WHERE seq <= ? AND table_name IN (${SYNC_TABLES.map(() => '?').join(', ')})`, [
        marker.high,
        ...SYNC_TABLES,
      ])
      await kvDelete(t, KV_KEYS.syncUpload)
      await kvDelete(t, KV_KEYS.syncReplaceZone)
      await kvDelete(t, KV_KEYS.syncReplaceHeld)
      await kvDelete(t, KV_KEYS.firstUpload)
      await kvDelete(t, KV_KEYS.uploadedPantry)
      await kvWriteJson(t, KV_KEYS.syncTokens, { ...(await readTokens(t)), ...(marker.wholeFetch ? { zone: null } : {}), afterUpload: true })
      await writeStatus(t, { lastSuccessAt: this.nowIso(), lastError: null, paused: null, ...(await this.counts(t)) })
    })
  }

  // -------------------------------------------------------------------------
  // Join (12.4)
  // -------------------------------------------------------------------------

  /**
   * Join the household in `zone` through the pull pipeline: the synced tables
   * are replaced, invalid records and orphans go to quarantine, the PIN and
   * every Keychain item stay. Holds the busy lock ('join') throughout.
   *
   * With `householdId` (the household the question was about, which decided what it
   * said about albums and photos), a Meta that names another household answers
   * 'changed' before anything local changes (#331 item 3).
   *
   * With `stopped` (7.2 step 4, #432) the household may be one whose upload stopped before it finished. This device
   * takes that upload over before it changes anything here, and finishes it after the join, with nothing deleted.
   */
  async join(zone: ZoneRef, opts: { householdId?: string | null; stopped?: boolean; expectNoHousehold?: boolean } = {}): Promise<JoinResult> {
    if (!this.joinLock.tryStart()) return { kind: 'busy' }
    const token = newEpoch()
    // A household that came since the question would go with no warning, backup or PIN (#479).
    const householdCame = async (d: Driver) => opts.expectNoHousehold === true && (await this.localHouseholdId(d)) !== null
    try {
      if (await householdCame(this.db)) return { kind: 'household_here' }
      await kvWrite(this.db, KV_KEYS.syncJoin, token)
      const stillOurs = async () => {
        if ((await kvRead(this.db, KV_KEYS.syncJoin)) !== token) throw new JoinCancelled()
      }
      // Pre-flight (7.4 step 3): nothing local changes unless every check passes.
      await stillOurs()
      const metaRec = await this.transport.fetchMeta(zone)
      if (!metaRec) return { kind: 'not_ready' }
      const meta = readMeta(metaRec)
      if (meta.proto > SYNC_PROTOCOL_VERSION) return { kind: 'update_required' }
      const takeOver = opts.stopped === true && meta.ready !== 1
      if (meta.ready !== 1 && !takeOver) return { kind: 'not_ready' }
      if (opts.householdId != null && meta.householdId !== opts.householdId) return { kind: 'changed' }
      const fetched = await this.fetchAll(null, zone, null, stillOurs)
      if (fetched.records.some((r) => isNewerShape(r, this.codec))) {
        return { kind: 'update_required' }
      }
      const household = fetched.records.find((r) => r.name === recordName('households', meta.householdId))
      const problem = household ? await this.householdProblem(household) : 'the household is missing from iCloud'
      if (problem) return { kind: 'household_invalid', detail: problem }
      if (takeOver) {
        await stillOurs()
        const claimed = await this.transport.saveMeta(zone, { ...meta, uploader: await this.deviceId(), heartbeatAt: this.nowIso() }, metaRec.systemFields)
        // The other device went on with its upload, or finished it.
        if (!claimed.ok) return { kind: 'changed' }
      }

      const env = await this.env(false)
      const attempt = (forceQuarantine?: ReadonlySet<string>) =>
        this.db.tx(async (t) => {
          if ((await kvRead(t, KV_KEYS.syncJoin)) !== token) return null
          // Again: the welcome screen's wizard does not take the lock.
          if (await householdCame(t)) return 'household_here' as const
          const sameHousehold = (await this.localHouseholdId(t)) === meta.householdId
          for (const table of [...SYNC_TABLES].reverse()) {
            if (table === 'households' && sameHousehold) continue
            await t.run(`DELETE FROM "${table}"`)
          }
          await t.run(`DELETE FROM change_log WHERE table_name IN (${SYNC_TABLES.map(() => '?').join(', ')})`, SYNC_TABLES)
          await t.run('DELETE FROM sync_records')
          await t.run('DELETE FROM sync_quarantine')
          await t.run('DELETE FROM sync_files')
          await t.run(`DELETE FROM kv WHERE key LIKE 'sync.%' AND key <> ?`, [KV_KEYS.syncJoin])
          await kvDelete(t, KV_KEYS.uploadedPantry)
          const r = await applyBatch(t, env, {
            mode: 'join',
            records: fetched.records,
            deletions: [],
            joinHouseholdId: meta.householdId,
            forceQuarantine,
          })
          await noteOverrideMasters(t, this.overrideVersions(fetched.records), true)
          await noteFileRecords(t, fetched.files, [])
          // The join replaced albums and media with iCloud's (phase 5).
          await markMediaBaseline(t)
          await kvWrite(t, KV_KEYS.onboardingComplete, '1')
          await kvWrite(t, KV_KEYS.pantryKeyVersion, String(INGREDIENT_KEY_VERSION.storage))
          await kvWrite(t, KV_KEYS.syncEnabled, '1')
          await kvWrite(t, KV_KEYS.syncEpoch, newEpoch())
          await kvWriteJson(t, KV_KEYS.syncZone, { scope: this.transport.scope, zoneName: zone.zoneName, ownerName: zone.ownerName } satisfies StoredZone)
          await kvWriteJson(t, KV_KEYS.syncTokens, { zone: fetched.token, db: null })
          if (takeOver) {
            // Every row that came is known as it is in iCloud, so the upload sends none of them again.
            const had = Object.fromEntries(fetched.records.map((rec) => [rec.name, rec.changeTag]))
            const marker: UploadMarker = { mode: 'replace', how: 'merge', high: 0, table: null, afterId: null, shape: this.codec.shape }
            await kvWriteJson(t, KV_KEYS.syncUpload, marker)
            await kvWriteJson(t, KV_KEYS.syncReplaceZone, { lacked: {}, had } satisfies ReplaceZone)
          }
          // A Replace claimed between the check above and the fetch, as a pull notes it (8.1 step 2, #407).
          else if (fetched.meta) await noteReplacing(t, { ready: fetched.meta.ready, tag: fetched.metaTag }, this.now().getTime(), true)
          await kvWrite(t, KV_KEYS.syncQuarantineChecked, this.recheckKey)
          await kvDelete(t, KV_KEYS.syncJoin)
          const me = await kvRead(t, KV_KEYS.currentMemberId)
          if (me !== null && !(await t.get('SELECT 1 AS x FROM members WHERE id = ? AND household_id = ?', [me, meta.householdId]))) {
            await kvDelete(t, KV_KEYS.currentMemberId)
            await kvDelete(t, KV_KEYS.tappedMemberId)
          }
          await writeStatus(t, { lastSuccessAt: this.nowIso(), ...(await this.counts(t)) })
          return r
        })
      let res: ApplyResult | 'household_here' | null
      try {
        res = await attempt()
      } catch (err) {
        if (!(err instanceof ForeignKeyCheckError)) throw err
        res = await attempt(new Set(err.names))
      }
      if (res === null) return { kind: 'cancelled' }
      if (res === 'household_here') return { kind: 'household_here' }
      for (const f of res.folds) this.onFold(f)
      for (const c of res.masterChoices) this.onMasterChoice(c)
      this.emitAll()
      return { kind: 'joined', quarantined: res.quarantined.length }
    } catch (err) {
      if (err instanceof JoinCancelled) return { kind: 'cancelled' }
      throw err
    } finally {
      try {
        if ((await kvRead(this.db, KV_KEYS.syncJoin)) === token) await kvDelete(this.db, KV_KEYS.syncJoin)
      } finally {
        this.joinLock.end()
      }
    }
  }

  /** Why the households record cannot be installed here, or null (7.4 step 3). */
  private async householdProblem(rec: RemoteRecord): Promise<string | null> {
    const decoded = readRowRecord(rec)
    if ('error' in decoded) return decoded.error
    try {
      if (typeof decoded.data !== 'object' || decoded.data === null || Array.isArray(decoded.data)) return 'the household row is not an object'
      const upgraded = upgradeRow('households', decoded.data as Record<string, unknown>, decoded.shape, this.codec)
      const row = validateRow('households', await columnsOf(this.db, 'households'), upgraded, { sync: { rowId: decoded.rowId } })
      return this.extraValidate?.('households', row) ?? null
    } catch (err) {
      return err instanceof BackupError ? (err.detail ?? err.message) : err instanceof Error ? err.message : String(err)
    }
  }
}

class JoinCancelled extends Error {}

/** What a merge remembers of the zone: as if other devices had changed every record in it since (#432). */
const allElsewhere = ({ had }: ReplaceZone): ReplaceZone => ({ lacked: {}, had: Object.fromEntries(Object.keys(had).map((name) => [name, ''])) })

/**
 * The strongly connected components of a graph (Tarjan's algorithm, iterative),
 * each sorted, in an order where a component comes after every component it
 * reaches: following `next` from a node finds what it depends on, which comes first.
 */
export function stronglyConnected(nodes: readonly string[], next: (node: string) => readonly string[]): string[][] {
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const stack: string[] = []
  const onStack = new Set<string>()
  const out: string[][] = []
  for (const root of nodes) {
    if (index.has(root)) continue
    const frames: { node: string; edges: readonly string[]; i: number }[] = []
    const enter = (node: string) => {
      index.set(node, index.size)
      low.set(node, index.get(node)!)
      stack.push(node)
      onStack.add(node)
      frames.push({ node, edges: next(node), i: 0 })
    }
    enter(root)
    while (frames.length > 0) {
      const f = frames[frames.length - 1]
      if (f.i < f.edges.length) {
        const w = f.edges[f.i++]
        if (!index.has(w)) enter(w)
        else if (onStack.has(w)) low.set(f.node, Math.min(low.get(f.node)!, index.get(w)!))
        continue
      }
      frames.pop()
      if (frames.length > 0) {
        const parent = frames[frames.length - 1].node
        low.set(parent, Math.min(low.get(parent)!, low.get(f.node)!))
      }
      if (low.get(f.node) === index.get(f.node)) {
        const component: string[] = []
        for (let w = stack.pop()!; ; w = stack.pop()!) {
          onStack.delete(w)
          component.push(w)
          if (w === f.node) break
        }
        out.push(component.sort())
      }
    }
  }
  return out
}

/**
 * An album and its cover photo reference each other (albums.cover_media_id and
 * media.album_id, both ON DELETE SET NULL): when both have a pending save, the two go
 * together in one atomic group that no batch boundary or halving splits (8.1 step 2,
 * phase 5), so another device never receives one without the other (a full fetch in
 * between would take the cover for deleted and clear it). The pairs go after every
 * other album save and before the other photo saves, so a cover's own album, when it
 * is another one, is saved first; a pair whose cover belongs to a later pair's album
 * is left as it is. Items already in a group are left as they are, and so is a pair
 * whose group CloudKit refused as one request in this push (`ungrouped`, as for the
 * other groups).
 */
export function groupAlbumCovers<T extends { name: string; table: string; id: string; op: BatchOp; group?: string }>(
  items: readonly T[],
  ungrouped: ReadonlySet<string> = new Set()
): T[] {
  const at = new Map(items.map((item, i) => [item.name, i]))
  const rowOf = (item: T): Record<string, unknown> | null => {
    if (item.op.kind !== 'save') return null
    try {
      const row: unknown = JSON.parse(item.op.fields.data)
      return typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : null
    } catch {
      return null
    }
  }
  let pairs: { album: T; cover: T; ownAlbum: string | null }[] = []
  const taken = new Set<string>()
  for (const item of items) {
    if (item.table !== 'albums' || item.op.kind !== 'save' || item.group !== undefined || ungrouped.has(`cover:${item.id}`)) continue
    const cover = rowOf(item)?.cover_media_id
    if (typeof cover !== 'string') continue
    const coverName = recordName('media', cover)
    const ci = at.get(coverName)
    if (ci === undefined || taken.has(coverName)) continue
    const coverItem = items[ci]
    if (coverItem.op.kind !== 'save' || coverItem.group !== undefined) continue
    const own = rowOf(coverItem)?.album_id
    pairs.push({ album: item, cover: coverItem, ownAlbum: typeof own === 'string' ? recordName('albums', own) : null })
    taken.add(coverName)
  }
  // A cover whose own album is the album of a later pair would go ahead of it: that pair stays unpaired.
  pairs = pairs.filter((p, i) => !pairs.slice(i + 1).some((later) => later.album.name === p.ownAlbum))
  if (pairs.length === 0) return [...items]
  const moved = new Set(pairs.flatMap((p) => [p.album.name, p.cover.name]))
  const rest = items.filter((item) => !moved.has(item.name))
  // After the last save of a table up to albums (and the rest of its group), before the photos.
  let insertAt = 0
  for (const [i, item] of rest.entries()) if (item.op.kind === 'save' && tableOrder(item.table) <= tableOrder('albums')) insertAt = i + 1
  while (insertAt > 0 && insertAt < rest.length && rest[insertAt - 1].group !== undefined && rest[insertAt].group === rest[insertAt - 1].group) insertAt++
  const grouped = pairs.flatMap(({ album, cover }) => {
    const group = `cover:${album.id}`
    return [
      { ...album, group, op: { ...album.op, group } },
      { ...cover, group, op: { ...cover.op, group } },
    ]
  })
  return [...rest.slice(0, insertAt), ...grouped, ...rest.slice(insertAt)]
}

/** Whether a recurrence rule ends (UNTIL or COUNT), as the old master a series split keeps always does (splitRule in lib/recurrence.ts). */
function seriesEnds(rule: string): boolean {
  return /(^|[;:])\s*(UNTIL|COUNT)=/i.test(rule)
}

/** A record written by a build with a newer sync shape than `codec`'s. */
function isNewerShape(rec: RemoteRecord, codec: SyncCodec): boolean {
  return typeof rec.fields.shape === 'number' && rec.fields.shape > codec.shape
}

/**
 * Order the push (8.1 step 2): saves in foreign-key order (series masters
 * before their exceptions), deletions in reverse order (children first),
 * except that each natural-key table's deletions, with its cascade children's,
 * go just ahead of that table's first save, so another device never receives
 * a key's new holder without the old holder's deletion; within such a table,
 * saves of records already in the cloud go ahead of new rows. Every pending save of
 * an events exception, with every pending series master save ahead of them,
 * goes ahead of the events deletions sent that early: a series split moves
 * exceptions to a new master and deletes the old one, and the move must not
 * reach another device after the deletion, whose cascade would remove the
 * exception (#286); a split that keeps the old master ends it, and that end
 * goes with the moves too (R2-2), ahead of the new master: masters already in
 * the cloud go first. `split`: a series split is pending (an override in the
 * cloud moves to a new master); every pending exception save (of any series,
 * the moved ones among them) and every pending series master save then form
 * the same run at the events table even when no events deletion is sent,
 * followed by the events-family deletions not sent yet (event_members, when no
 * meals save went first), so they can go as one group (#314). Masters and exceptions
 * never hold a natural key (events_meal_single).
 */
export function orderForPush<
  T extends { table: string; id: string; op: BatchOp; child: boolean; master?: string | null; series?: boolean; rank?: number; keyMove?: boolean },
>(items: readonly T[], onMoves?: (run: readonly T[]) => void, split = false): T[] {
  const byId = (a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  const saves = items
    .filter((i) => i.op.kind === 'save')
    .sort((a, b) => tableOrder(a.table) - tableOrder(b.table) || Number(a.child) - Number(b.child) || byId(a, b))
  // Within a table, deletions in log order: a cascade logs the children first (an override before its master).
  const deletes = items
    .filter((i) => i.op.kind === 'delete')
    .sort((a, b) => tableOrder(b.table) - tableOrder(a.table) || (a.rank ?? 0) - (b.rank ?? 0) || byId(a, b))
  const moved = new Set<T>()
  const sent = new Set<T>()
  const out: T[] = []
  for (const table of SYNC_TABLES) {
    if (!saves.some((s) => s.table === table && !sent.has(s))) continue
    if (NATURAL_KEY_TABLES.has(table)) {
      const family = new Set([table, ...(CASCADE_CHILDREN[table] ?? [])])
      const early = deletes.filter((d) => !moved.has(d) && family.has(d.table))
      const from = out.length
      if (early.some((d) => d.table === 'events') || (split && table === 'events')) {
        // Moves before deletions: the exceptions and every pending series master (a kept old
        // master's end among them), masters first, and among them those already in the cloud
        // first, so a split's old master lands no later than its new one: should CloudKit refuse
        // the old one, the new one is still pending and its moves wait with it (8.1 step 3).
        // A pending split without an events deletion forms the same run (#314), so its moves
        // and the old series' end can go as one group too.
        const masters = new Set(saves.filter((s) => s.child && !sent.has(s)).map((s) => s.master))
        const inCloudFirst = (s: T) => Number(s.op.kind === 'save' && s.op.systemFields !== null)
        const movers = saves.filter((s) => s.table === 'events' && !sent.has(s) && (s.child || s.series || masters.has(s.op.name)))
        movers.sort((a, b) => Number(a.child) - Number(b.child) || inCloudFirst(b) - inCloudFirst(a))
        for (const s of movers) {
          out.push(s)
          sent.add(s)
        }
      }
      const movesEnd = out.length
      for (const d of early) {
        out.push(d)
        moved.add(d)
      }
      // The moves and the deletions sent with them (if any), which the push may send as one group.
      if (movesEnd > from) onMoves?.(out.slice(from))
    }
    // In a natural-key table, the saves of records already in the cloud (a row moving off its
    // key) go ahead of new rows (which may take that key), masters still ahead of exceptions:
    // across a batch boundary another device would otherwise fold the new row with the old
    // version of the moved one (8.1 step 2).
    // Key-holding saves of records in the cloud come first, next to each other, so they can go as one group (#292).
    const inCloud = (s: T) => (s.keyMove ? 2 : 0) + Number(s.op.kind === 'save' && s.op.systemFields !== null)
    const rest = saves.filter((s) => s.table === table && !sent.has(s))
    if (NATURAL_KEY_TABLES.has(table)) rest.sort((a, b) => Number(a.child) - Number(b.child) || inCloud(b) - inCloud(a))
    for (const s of rest) {
      out.push(s)
      sent.add(s)
    }
  }
  for (const d of deletes) if (!moved.has(d)) out.push(d)
  return out
}

export { META_NAME }
