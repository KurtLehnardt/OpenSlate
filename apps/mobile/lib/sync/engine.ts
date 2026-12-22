/**
 * The household sync engine (docs/specs/household-sync.md sections 7, 8, 11,
 * 12.4): push, pull, the resumable first upload and Replace, reconcile after
 * an expired change token, and join. Pure TypeScript over a Driver and a
 * SyncTransport, so it runs under vitest in node against FakeCloudKit.
 *
 * Phase 1: nothing in the app imports lib/sync yet, so sync stays off and no
 * CloudKit call is ever made. Phase 3 builds the engine in
 * components/sync/syncRuntime.ts with the CloudKit transport.
 *
 * Every transaction a cycle runs (apply, acknowledge, conflict resolution,
 * quarantine recheck, upload marker) first checks that sync is still on under
 * the epoch the cycle started with, and the cycle reads the epoch again before
 * every transport call (8.10). A join is guarded by the busy lock and its own
 * token instead (12.4).
 */
import { INGREDIENT_KEY_VERSION } from '@skylite/shared'
import { emit as busEmit, emitAll as busEmitAll } from '../db/bus'
import type { Driver } from '../db/driver'
import { KV_KEYS } from '../db/kv-keys'
import { columnsOf, validateRow, isValidRecordName, BackupError, type BackupRow } from '../db/row-validator'
import { endBackupJob, tryStartBackupJob } from '../backup/busy'
import { applyBatch, ForeignKeyCheckError, type ApplyEnv, type ApplyInput, type ApplyResult, type Fold } from './apply'
import {
  DEFAULT_CODEC,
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
import { CASCADE_CHILDREN, NATURAL_KEY_TABLES } from './merge'
import { addMs, isStamp, makeStamp, maxIso, nextStamp, stampTime } from './stamps'
import {
  assertEpoch,
  compactTombstones,
  currentEpoch,
  deleteLogEntries,
  EpochChangedError,
  kvDelete,
  kvRead,
  kvWrite,
  kvWriteJson,
  newEpoch,
  readHeldBack,
  readStatus,
  readTokens,
  readUploadMarker,
  readZone,
  turnOffSync,
  writeStatus,
  type HeldBackEntry,
  type OffNotice,
  type PauseReason,
  type StoredZone,
  type UploadMarker,
} from './state'
import {
  PERMANENT_RECORD_CODES,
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
/** Records per page of the zone change feed. */
export const PAGE_SIZE = 400
/** The upload heartbeat is refreshed at most this often (8.1 step 6). */
export const HEARTBEAT_MS = 60_000
/** An upload whose heartbeat is older than this has stopped (7.2 step 4). */
export const STALE_UPLOAD_MS = 10 * 60_000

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
  /** The join's busy lock (lib/backup/busy.ts, job 'join'). */
  joinLock?: { tryStart(): boolean; end(): void }
  /** Called after a commit for each row a natural-key collision or fold deleted (tests check that no row is lost). */
  onFold?: (fold: Fold) => void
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
  /** Another device is uploading (fresh heartbeat): try again later; nothing changed. */
  | { kind: 'busy' }
  /** Another device's upload stopped: offer Replace and Delete the household from iCloud. */
  | { kind: 'stalled'; zone: ZoneRef }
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
}

interface PushOutcome {
  pushed: number
  hadConflicts: boolean
  paused?: PauseReason
  stop?: { code: string; retryAfterSeconds?: number }
}

class UploadTakenOver extends Error {}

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

/** The sort key the upload walks a table in: events masters before their exceptions. */
const uploadKey = (table: string) =>
  table === 'events' ? `(CASE WHEN recurrence_parent_id IS NULL THEN '0' ELSE '1' END || id)` : 'id'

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
  private readonly joinLock: { tryStart(): boolean; end(): void }
  private readonly onFold: (fold: Fold) => void
  private deviceIdCache: string | null = null
  private readonly fkCache = new Map<string, readonly { table: string; from: string }[]>()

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
    this.joinLock = opts.joinLock ?? { tryStart: () => tryStartBackupJob('join'), end: () => endBackupJob('join') }
    this.onFold = opts.onFold ?? (() => undefined)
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
      const first = await this.pull(ctx)
      if (first.kind !== 'ok') return first
      const push = await this.push(ctx)
      if (push.paused) return { kind: 'paused', reason: push.paused }
      let applied = first.applied
      if (push.hadConflicts) {
        const second = await this.pull(ctx)
        if (second.kind !== 'ok') return second
        applied += second.applied
      }
      if (push.stop) {
        // iCloud storage full: pushes pause, pulls continue (8.9).
        const paused = push.stop.code === 'quotaExceeded' ? 'quota' : push.stop.code === 'permissionFailure' ? 'permission' : undefined
        return await this.recordError(ctx, push.stop.code, push.stop.retryAfterSeconds, paused)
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
      await writeStatus(t, { lastSuccessAt: now.toISOString(), lastError: null, paused: null, retryAt: null, compactedAt, ...counts })
    })
  }

  private async counts(t: Driver): Promise<{ quarantined: number; heldBack: number }> {
    const q = (await t.get<{ n: number }>('SELECT count(*) AS n FROM sync_quarantine'))!.n
    return { quarantined: q, heldBack: Object.keys(await readHeldBack(t)).length }
  }

  private async recordError(ctx: Ctx, code: string, retryAfterSeconds?: number, paused?: PauseReason): Promise<CycleResult> {
    try {
      await this.db.tx(async (t) => {
        await assertEpoch(t, ctx.epoch)
        const retryAt = retryAfterSeconds ? new Date(this.now().getTime() + retryAfterSeconds * 1000).toISOString() : null
        await writeStatus(t, { lastError: code, retryAt, ...(paused ? { paused, pausedBuild: this.build } : {}), ...(await this.counts(t)) })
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
      const page = await this.transport.fetchChanges(zone, next, this.pageSize)
      for (const r of page.records) buffer.set(r.name, r)
      for (const n of page.deleted) buffer.set(n, null)
      next = page.token
      if (!page.moreComing) break
    }
    const records: RemoteRecord[] = []
    const deletions: string[] = []
    let meta: MetaFields | null = null
    for (const [name, rec] of buffer) {
      if (rec === null) {
        if (parseRecordName(name)) deletions.push(name)
        continue
      }
      if (rec.type === RECORD_TYPES.row) records.push(rec)
      else if (rec.type === RECORD_TYPES.meta) meta = readMeta(rec)
      // cloudkit.share and (until phase 5) File records are not rows: ignored, never reported.
    }
    return { records, deletions, meta, token: next as string }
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
    if (tokens.zone === null) return this.reconcile(ctx, dbChanges.token)
    let fetched: Awaited<ReturnType<SyncEngine['fetchAll']>>
    try {
      fetched = await this.fetchAll(ctx, ctx.zone, tokens.zone)
    } catch (err) {
      if (err instanceof SyncTransportError && err.code === 'changeTokenExpired') return this.reconcile(ctx, dbChanges.token)
      throw err
    }
    const res = await this.applyTx(
      ctx,
      { mode: 'pull', records: fetched.records, deletions: fetched.deletions, meta: fetched.meta },
      { zone: fetched.token, db: dbChanges.token }
    )
    if (res.paused) return { kind: 'paused', reason: res.paused }
    return { kind: 'ok', applied: res.applied }
  }

  /** Expired change token (8.4): fetch the whole zone and reconcile. */
  private async reconcile(ctx: Ctx, dbToken: string): Promise<{ kind: 'ok'; applied: number } | Exclude<CycleResult, { kind: 'ok' }>> {
    const fetched = await this.fetchAll(ctx, ctx.zone, null)
    const zoneNames = new Set(fetched.records.map((r) => r.name))
    // A local row of a synced table that was in the cloud (a live sync_records
    // entry) and is not in the zone has been deleted elsewhere.
    const live = await this.db.all<{ table_name: string; row_id: string }>('SELECT table_name, row_id FROM sync_records WHERE deleted = 0')
    const deletions = live
      .map((r) => recordName(r.table_name, r.row_id))
      .filter((n) => !zoneNames.has(n) && isSyncTable(parseRecordName(n)!.table))
    const res = await this.applyTx(
      ctx,
      { mode: 'reconcile', records: fetched.records, deletions, meta: fetched.meta, zoneNames },
      { zone: fetched.token, db: dbToken }
    )
    if (res.paused) return { kind: 'paused', reason: res.paused }
    return { kind: 'ok', applied: res.applied }
  }

  /**
   * applyBatch in an epoch-checked transaction, with the new tokens when it
   * applied. A failed foreign_key_check rolls back and runs once more with the
   * offending records quarantined from the start (8.2 step 5).
   */
  private async applyTx(ctx: Ctx, input: ApplyInput, tokens?: { zone: string; db: string }): Promise<ApplyResult> {
    const recheck = (await kvRead(this.db, KV_KEYS.syncQuarantineChecked)) !== this.recheckKey
    const env = await this.env(recheck)
    const attempt = (forceQuarantine?: ReadonlySet<string>) =>
      this.db.tx(async (t) => {
        await assertEpoch(t, ctx.epoch)
        const r = await applyBatch(t, env, { ...input, forceQuarantine })
        if (r.paused) {
          await writeStatus(t, { paused: r.paused })
          return r
        }
        if (tokens) await kvWriteJson(t, KV_KEYS.syncTokens, tokens)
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
    return res
  }

  // -------------------------------------------------------------------------
  // Push (8.1)
  // -------------------------------------------------------------------------

  /** The foreign keys of a synced table (PRAGMA foreign_key_list), cached. */
  private async foreignKeys(table: string): Promise<readonly { table: string; from: string }[]> {
    let fks = this.fkCache.get(table)
    if (!fks) {
      fks = (await this.db.all<{ table: string; from: string }>(`PRAGMA foreign_key_list("${table}")`)).filter((fk) => isSyncTable(fk.table))
      this.fkCache.set(table, fks)
    }
    return fks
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

  /** Whether this device knows the record is in the cloud (a live sync_records entry). */
  private async isLive(name: string): Promise<boolean> {
    const p = parseRecordName(name)
    if (!p) return false
    const r = await this.db.get<{ deleted: number }>('SELECT deleted FROM sync_records WHERE table_name = ? AND row_id = ?', [p.table, p.rowId])
    return !!r && r.deleted === 0
  }

  /** Collect the pending changes up to `high` as ordered batch items (8.1 steps 1 to 3). */
  private async plan(ctx: Ctx, high: number): Promise<PushItem[]> {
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
    /** Held-back records that are not in the cloud: a save that references one is not sent either (8.1 step 3). */
    const notSent = new Set<string>()
    /** Tables with a held-back save of a record that is in the cloud. */
    const heldInCloud = new Set<string>()
    const hold = (name: string, table: string, live: boolean) => {
      if (live) heldInCloud.add(table)
      else notSent.add(name)
    }
    const saves = new Map<string, { parents: string[]; live: boolean }>()
    for (const e of entries) {
      const name = recordName(e.table_name, e.row_id)
      const known = await this.db.get<{ system_fields: string | null; stamp: string; deleted: number }>(
        'SELECT system_fields, stamp, deleted FROM sync_records WHERE table_name = ? AND row_id = ?',
        [e.table_name, e.row_id]
      )
      const live = !!known && known.deleted === 0
      if (heldBack[name] && !stale.has(name)) {
        hold(name, e.table_name, live)
        continue
      }
      const row = e.op === 'D' ? null : await this.db.get<BackupRow>(`SELECT * FROM "${e.table_name}" WHERE id = ?`, [e.row_id])
      if (!row) {
        const item: PushItem = { name, table: e.table_name, id: e.row_id, seq: e.seq, op: { kind: 'delete', name }, stamp: '', child: false }
        // A record with an invalid name never reached the cloud: nothing to delete there.
        if (!isValidRecordName(name)) localAcks.push(item)
        else items.push(item)
        continue
      }
      const stamp = nextStamp(row.updated_at, known?.stamp, deviceId)
      const fields = encodeRow(e.table_name, row, stamp, this.codec)
      const item: PushItem = {
        name,
        table: e.table_name,
        id: e.row_id,
        seq: e.seq,
        op: { kind: 'save', name, fields, systemFields: known && known.deleted === 0 ? known.system_fields : null },
        stamp,
        child: e.table_name === 'events' && row.recurrence_parent_id !== null,
      }
      const reason = holdBackReason(name, fields)
      if (reason) {
        toHold.push({ item, code: reason })
        hold(name, e.table_name, live)
      } else {
        items.push(item)
        saves.set(name, { parents: await this.parentsOf(e.table_name, row), live })
      }
    }
    if (stale.size > 0 || toHold.length > 0 || localAcks.length > 0) {
      await this.db.tx(async (t) => {
        await assertEpoch(t, ctx.epoch)
        const hb = await readHeldBack(t)
        for (const name of stale) delete hb[name]
        for (const { item, code } of toHold) hb[item.name] = { seq: item.seq, code, build: this.build }
        await kvWriteJson(t, KV_KEYS.syncHeldBack, hb)
        await this.ackDeletes(t, localAcks, high)
        await writeStatus(t, await this.counts(t))
      })
    }
    // The children of a held-back save that is not in the cloud wait with it, and so
    // do theirs: in push order a parent comes before its children. They keep their
    // log entries and go once the parent does; they are not listed in sync.heldBack.
    const ordered = orderForPush(items)
    const waiting = new Set<string>()
    for (const item of ordered) {
      const save = saves.get(item.name)
      if (item.op.kind !== 'save' || !save || !save.parents.some((p) => notSent.has(p))) continue
      waiting.add(item.name)
      hold(item.name, item.table, save.live)
    }
    // A record in the cloud whose save is not sent may still reference a row this
    // device deleted: an ON DELETE SET NULL update held back with it, or a row
    // moved to another parent. The push cannot tell which row (the log keeps no
    // row data), so the deletions of every table such a record references wait too,
    // and, as a row whose deletion waits stays in the cloud, those of the tables it references.
    const deleting = new Set(ordered.filter((i) => i.op.kind === 'delete').map((i) => i.table))
    const keep = new Set<string>()
    const from = [...heldInCloud]
    while (from.length > 0) {
      for (const fk of await this.foreignKeys(from.pop()!)) {
        if (keep.has(fk.table)) continue
        keep.add(fk.table)
        if (deleting.has(fk.table)) from.push(fk.table)
      }
    }
    return ordered.filter((item) => !waiting.has(item.name) && !(item.op.kind === 'delete' && keep.has(item.table)))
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
      for (const item of deletedItems) {
        if (hb[item.name]) {
          delete hb[item.name]
          hbChanged = true
        }
      }
      if (hbChanged) await kvWriteJson(t, KV_KEYS.syncHeldBack, hb)
    })
  }

  private async push(ctx: Ctx): Promise<PushOutcome> {
    const high = await this.maxSeq()
    let pushed = 0
    let hadConflicts = false
    let failuresInRow = 0
    // Planned once; planned again from the log only after a failed batch was handled,
    // so a deletion's local cascade never pushes rows it removed (8.1 step 3).
    let items = await this.plan(ctx, high)
    for (let guard = 0; items.length > 0 && guard < 100_000; guard++) {
      const batch = items.slice(0, this.batchSize)
      await this.guard(ctx)
      const res = await this.transport.modifyAtomic(
        ctx.zone,
        batch.map((b) => b.op)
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
        const records = res.conflicts.map((c) => c.server).filter((r) => r.type === RECORD_TYPES.row)
        const r = await this.applyTx(ctx, { mode: 'conflict', records, deletions: [], dropUpTo: high })
        if (r.paused) return { pushed, hadConflicts, paused: r.paused }
      }
      if (res.gone.length > 0) {
        // unknownItem on a save: the record was deleted meanwhile, a pulled deletion (8.4).
        await this.applyTx(ctx, { mode: 'conflict', records: [], deletions: res.gone, dropUpTo: high })
      }
      // Only a save is held back. A deletion never is: its parent's deletion, sent
      // after it, would leave the child in the cloud without its parent, and the
      // push cannot tell a deleted row's parent. It waits like any other failure.
      const permanent = res.failed.filter((f) => PERMANENT_RECORD_CODES.has(f.code) && batch.some((b) => b.name === f.name && b.op.kind === 'save'))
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
      const other = res.failed.filter((f) => !permanent.includes(f))
      if (other.length > 0) {
        const retry = Math.max(0, ...other.map((f) => f.retryAfterSeconds ?? 0))
        const code = other.some((f) => f.code === 'quotaExceeded') ? 'quotaExceeded' : other[0].code
        return { pushed, hadConflicts, stop: { code, retryAfterSeconds: retry || undefined } }
      }
      failuresInRow++
      if (failuresInRow >= 2) return { pushed, hadConflicts, stop: { code: 'batchFailed' } }
      items = await this.plan(ctx, high)
    }
    return { pushed, hadConflicts }
  }

  // -------------------------------------------------------------------------
  // Turning sync on, the first upload and Replace (7.2, 8.1 step 6, 11.2)
  // -------------------------------------------------------------------------

  private async localHouseholdId(d: Driver = this.db): Promise<string | null> {
    return (await d.get<{ id: string }>('SELECT id FROM households'))?.id ?? null
  }

  /** One transaction that turns sync on with a new epoch and the upload marker (7.2 step 3). */
  private async startUpload(zone: ZoneRef, mode: UploadMarker['mode']): Promise<void> {
    await this.db.tx(async (t) => {
      await t.run(`DELETE FROM kv WHERE key LIKE 'sync.%'`)
      await t.run('DELETE FROM sync_records')
      await t.run('DELETE FROM sync_quarantine')
      await kvWrite(t, KV_KEYS.syncEnabled, '1')
      await kvWrite(t, KV_KEYS.syncEpoch, newEpoch())
      await kvWriteJson(t, KV_KEYS.syncZone, { scope: this.transport.scope, zoneName: zone.zoneName, ownerName: zone.ownerName } satisfies StoredZone)
      const marker: UploadMarker = { mode, high: await this.maxSeq(t), table: null, afterId: null }
      await kvWriteJson(t, KV_KEYS.syncUpload, marker)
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
      const created = await this.transport.createMeta(zone, {
        proto: SYNC_PROTOCOL_VERSION,
        householdId,
        ready: 0,
        uploader: await this.deviceId(),
        heartbeatAt: this.nowIso(),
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
    // This device's own upload stopped (Turn off, Erase all data, a crash): start over through Replace.
    if (meta.uploader === (await this.deviceId())) return this.replace(zone)
    const beat = Date.parse(meta.heartbeatAt)
    if (!Number.isNaN(beat) && this.now().getTime() - beat < STALE_UPLOAD_MS) return { kind: 'busy' }
    return { kind: 'stalled', zone }
  }

  /**
   * Replace iCloud with this device's data (11.2): claim Meta with a
   * conditional save, then the resumable upload in 'replace' mode.
   */
  async replace(zone?: ZoneRef): Promise<TurnOnResult> {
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
      const created = await this.transport.createMeta(z, claim)
      if (!created.created) return { kind: 'conflict' }
      await this.startUpload(z, 'first')
      return { kind: 'uploading', mode: 'first' }
    }
    if (readMeta(metaRec).proto > SYNC_PROTOCOL_VERSION) return { kind: 'update_required' }
    // A record of a newer shape would be overwritten with this build's older
    // row (dropping its newer columns), or deleted as a table this build does
    // not know: Replace is refused before anything changes (8.7, 11.2).
    if (await this.zoneHasNewerShape(z)) return { kind: 'update_required' }
    const saved = await this.transport.saveMeta(z, claim, metaRec.systemFields)
    if (!saved.ok) return { kind: 'conflict' }
    await this.startUpload(z, 'replace')
    return { kind: 'uploading', mode: 'replace' }
  }

  /** Whether the zone holds a Row record of a newer sync shape than this build's (a newer build's columns or tables). */
  private async zoneHasNewerShape(zone: ZoneRef): Promise<boolean> {
    const { records } = await this.fetchAll(null, zone, null)
    return records.some((r) => isNewerShape(r, this.codec))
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
  async runUpload(): Promise<CycleResult> {
    const epoch = await currentEpoch(this.db)
    if (epoch === null) return { kind: 'off' }
    const marker0 = await readUploadMarker(this.db)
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
      const saveMeta = async (next: MetaFields) => {
        for (let i = 0; i < 2; i++) {
          await this.guard(ctx)
          const r = await this.transport.saveMeta(zone, next, metaFields)
          if (r.ok) {
            metaFields = r.systemFields
            meta = next
            return
          }
          const server = readMeta(r.server)
          if (server.uploader !== deviceId) throw new UploadTakenOver()
          metaFields = r.server.systemFields
        }
        throw new SyncTransportError('serviceUnavailable', 'Meta keeps changing')
      }
      const heartbeat = async () => {
        const now = this.now().getTime()
        if (now - lastBeat < HEARTBEAT_MS) return
        await saveMeta({ ...meta, heartbeatAt: this.nowIso() })
        lastBeat = now
      }
      await heartbeat()

      // Replace: the whole zone, for every record's system fields and stamp (11.2 step 2).
      let zoneRecords: Map<string, RemoteRecord> | null = null
      if (marker0.mode === 'replace') {
        const fetched = await this.fetchAll(ctx, zone, null)
        // A newer build wrote a record since Replace was chosen: nothing is
        // overwritten or deleted; the upload waits, paused, for an app update.
        if (fetched.records.some((r) => isNewerShape(r, this.codec))) return this.recordError(ctx, 'newer_shape', undefined, 'newer_shape')
        zoneRecords = new Map(fetched.records.map((r) => [r.name, r]))
        await this.db.tx(async (t) => {
          await assertEpoch(t, ctx.epoch)
          await kvWriteJson(t, KV_KEYS.syncTokens, { zone: fetched.token, db: null })
        })
      }

      let marker = marker0
      for (;;) {
        await heartbeat()
        const rows = await this.nextUploadRows(marker, this.batchSize)
        if (rows.length === 0) break
        const result = await this.uploadBatch(ctx, marker, rows, zoneRecords)
        if (result) return result
        const last = rows[rows.length - 1]
        marker = { ...marker, table: last.table, afterId: last.key }
      }

      if (marker0.mode === 'replace' && zoneRecords) {
        const stop = await this.replaceDeletions(ctx, zoneRecords)
        if (stop) return stop
      }

      await saveMeta({ ...meta, ready: 1, heartbeatAt: this.nowIso() })
      await this.finishUpload(ctx, marker)
      return { kind: 'uploaded' }
    } catch (err) {
      return this.handleError(ctx, err)
    }
  }

  /**
   * Save one batch of the upload, resending after conflicts; acknowledge it
   * and move the marker forward in one transaction. Returns a result when the
   * upload has to stop for now.
   */
  private async uploadBatch(
    ctx: Ctx,
    marker: UploadMarker,
    rows: readonly { table: string; row: BackupRow; key: string }[],
    zoneRecords: Map<string, RemoteRecord> | null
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
    }
    const held: { name: string; table: string; id: string; code: string }[] = []
    /** Rows whose parent is held back and not in the cloud: they wait with it (8.1 step 3). */
    const waiting: { name: string; table: string; id: string }[] = []
    /** Rows of this batch that will not be saved (held back or waiting) and are not in the zone. */
    const dropped = new Set<string>()
    const drop = (name: string) => {
      if (!zoneRecords?.has(name)) dropped.add(name)
    }
    const pendingNames = new Set<string>()
    // A parent is in the cloud when it is saved with this batch, was saved by an
    // earlier one (sync_records), or (Replace) is in the zone, which keeps every
    // record of a row this device has.
    const parentOk = async (p: string) => !dropped.has(p) && (pendingNames.has(p) || !!zoneRecords?.has(p) || (await this.isLive(p)))
    let pending: Up[] = []
    for (const { table, row } of rows) {
      const name = recordName(table, String(row.id))
      const r = zoneRecords?.get(name)
      let stamp: string
      if (zoneRecords) {
        // Replace overwrites: the stamp outranks the record in the zone (11.2 step 3).
        const rStamp = r && isStamp(r.fields.stamp) ? (r.fields.stamp as string) : null
        stamp = makeStamp(rStamp ? maxIso(nowIso, addMs(stampTime(rStamp), 1)) : nowIso, deviceId)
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
        held.push({ name, table, id: String(row.id), code: reason })
        drop(name)
        continue
      }
      const parents = await this.parentsOf(table, row)
      let ok = true
      for (const p of parents) if (ok && !(await parentOk(p))) ok = false
      if (!ok) {
        waiting.push({ name, table, id: String(row.id) })
        drop(name)
        continue
      }
      pending.push({ name, table, id: String(row.id), stamp, fields, systemFields: r?.systemFields ?? null, parents })
      pendingNames.add(name)
    }

    const done: { up: Up; changeTag: string; systemFields: string }[] = []
    for (let attempt = 0; pending.length > 0; attempt++) {
      if (attempt >= 3) return this.recordError(ctx, 'batchFailed')
      await this.guard(ctx)
      const res = await this.transport.modifyAtomic(
        ctx.zone,
        pending.map((u) => ({ kind: 'save', name: u.name, fields: u.fields, systemFields: u.systemFields }) as BatchOp)
      )
      const byName = new Map(pending.map((u) => [u.name, u]))
      for (const s of res.saved) {
        const up = byName.get(s.name)
        if (up) done.push({ up, changeTag: s.changeTag, systemFields: s.systemFields })
      }
      if (res.ok) break
      const savedNames = new Set(res.saved.map((s) => s.name))
      const next: Up[] = []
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
          // Someone wrote meanwhile: take the server's system fields and outrank its stamp.
          const time = isStamp(rStamp) ? maxIso(this.nowIso(), addMs(stampTime(rStamp as string), 1)) : this.nowIso()
          const stamp = makeStamp(maxIso(time, stampTime(up.stamp)), deviceId)
          const row = JSON.parse(up.fields.data) as Record<string, unknown>
          next.push({ ...up, stamp, fields: encodeRow(up.table, row, stamp, this.codec), systemFields: conflict.server.systemFields })
        } else if (res.gone.includes(up.name)) {
          next.push({ ...up, systemFields: null })
        } else if (failed && PERMANENT_RECORD_CODES.has(failed.code)) {
          held.push({ name: up.name, table: up.table, id: up.id, code: failed.code })
          pendingNames.delete(up.name)
          drop(up.name)
        } else if (failed) {
          // Keep what saved; the marker stays, so the next run sends the rest of this batch again.
          await this.ackUpload(ctx, null, done, held, [])
          return this.recordError(ctx, failed.code, failed.retryAfterSeconds)
        } else {
          next.push(up) // batchRequestFailed: sent again
        }
      }
      // The children of a row held back just now wait with it (in batch order, parents first).
      pending = []
      for (const up of next) {
        if (up.parents.some((p) => dropped.has(p))) {
          waiting.push({ name: up.name, table: up.table, id: up.id })
          pendingNames.delete(up.name)
          drop(up.name)
        } else pending.push(up)
      }
    }
    const last = rows[rows.length - 1]
    await this.ackUpload(ctx, { ...marker, table: last.table, afterId: last.key }, done, held, waiting)
    return null
  }

  /**
   * Record what an upload batch saved, held back and left waiting for a held-back
   * parent, and move the marker forward (null: leave it; the next run walks the
   * batch again).
   */
  private async ackUpload(
    ctx: Ctx,
    marker: UploadMarker | null,
    done: readonly { up: { table: string; id: string; name: string; stamp: string }; changeTag: string; systemFields: string }[],
    held: readonly { name: string; table: string; id: string; code: string }[],
    waiting: readonly { table: string; id: string }[]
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
      if (held.length > 0) {
        // A held-back row keeps a log entry above the upload's high-water mark,
        // so the ordinary push tries it again after its next edit or an app update.
        const hb = await readHeldBack(t)
        for (const h of held) {
          await t.run(`INSERT INTO change_log (table_name, row_id, op) VALUES (?, ?, 'U')`, [h.table, h.id])
          const seq = await this.maxSeq(t)
          hb[h.name] = { seq, code: h.code, build: this.build }
        }
        await kvWriteJson(t, KV_KEYS.syncHeldBack, hb)
      }
      // A row waiting for a held-back parent keeps a log entry the same way, without
      // a sync.heldBack entry: the ordinary push sends it once the parent is sent.
      for (const w of waiting) await t.run(`INSERT INTO change_log (table_name, row_id, op) VALUES (?, ?, 'U')`, [w.table, w.id])
      if (marker) await kvWriteJson(t, KV_KEYS.syncUpload, marker)
    })
  }

  /**
   * Replace, step 4: delete every Row record of the synced set that the zone
   * has and this device does not, children first. A record of any other table
   * (albums and media until phase 5, or a table of a newer build) is never
   * deleted: this build cannot tell whether this device would have it.
   */
  private async replaceDeletions(ctx: Ctx, zoneRecords: Map<string, RemoteRecord>): Promise<CycleResult | null> {
    const names: { name: string; table: string; id: string }[] = []
    for (const name of zoneRecords.keys()) {
      const p = parseRecordName(name)
      if (!p || !isSyncTable(p.table)) continue
      if (!(await this.db.get(`SELECT 1 AS x FROM "${p.table}" WHERE id = ?`, [p.rowId]))) names.push({ name, table: p.table, id: p.rowId })
    }
    names.sort((a, b) => tableOrder(b.table) - tableOrder(a.table))
    for (let i = 0; i < names.length; i += this.batchSize) {
      const batch = names.slice(i, i + this.batchSize)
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
      if (!res.ok) {
        const f = res.failed[0]
        return this.recordError(ctx, f?.code ?? 'batchFailed', f?.retryAfterSeconds)
      }
    }
    return null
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
   */
  async join(zone: ZoneRef): Promise<JoinResult> {
    if (!this.joinLock.tryStart()) return { kind: 'busy' }
    const token = newEpoch()
    try {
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
      if (meta.ready !== 1) return { kind: 'not_ready' }
      const fetched = await this.fetchAll(null, zone, null, stillOurs)
      if (fetched.records.some((r) => isNewerShape(r, this.codec))) {
        return { kind: 'update_required' }
      }
      const household = fetched.records.find((r) => r.name === recordName('households', meta.householdId))
      const problem = household ? await this.householdProblem(household) : 'the household is missing from iCloud'
      if (problem) return { kind: 'household_invalid', detail: problem }

      const env = await this.env(false)
      const attempt = (forceQuarantine?: ReadonlySet<string>) =>
        this.db.tx(async (t) => {
          if ((await kvRead(t, KV_KEYS.syncJoin)) !== token) return null
          const sameHousehold = (await this.localHouseholdId(t)) === meta.householdId
          for (const table of [...SYNC_TABLES].reverse()) {
            if (table === 'households' && sameHousehold) continue
            await t.run(`DELETE FROM "${table}"`)
          }
          await t.run(`DELETE FROM change_log WHERE table_name IN (${SYNC_TABLES.map(() => '?').join(', ')})`, SYNC_TABLES)
          await t.run('DELETE FROM sync_records')
          await t.run('DELETE FROM sync_quarantine')
          await t.run(`DELETE FROM kv WHERE key LIKE 'sync.%' AND key <> ?`, [KV_KEYS.syncJoin])
          const r = await applyBatch(t, env, {
            mode: 'join',
            records: fetched.records,
            deletions: [],
            joinHouseholdId: meta.householdId,
            forceQuarantine,
          })
          await kvWrite(t, KV_KEYS.onboardingComplete, '1')
          await kvWrite(t, KV_KEYS.pantryKeyVersion, String(INGREDIENT_KEY_VERSION.storage))
          await kvWrite(t, KV_KEYS.syncEnabled, '1')
          await kvWrite(t, KV_KEYS.syncEpoch, newEpoch())
          await kvWriteJson(t, KV_KEYS.syncZone, { scope: this.transport.scope, zoneName: zone.zoneName, ownerName: zone.ownerName } satisfies StoredZone)
          await kvWriteJson(t, KV_KEYS.syncTokens, { zone: fetched.token, db: null })
          await kvWrite(t, KV_KEYS.syncQuarantineChecked, this.recheckKey)
          await kvDelete(t, KV_KEYS.syncJoin)
          const me = await kvRead(t, KV_KEYS.currentMemberId)
          if (me !== null && !(await t.get('SELECT 1 AS x FROM members WHERE id = ? AND household_id = ?', [me, meta.householdId]))) {
            await kvDelete(t, KV_KEYS.currentMemberId)
          }
          await writeStatus(t, { lastSuccessAt: this.nowIso(), ...(await this.counts(t)) })
          return r
        })
      let res: ApplyResult | null
      try {
        res = await attempt()
      } catch (err) {
        if (!(err instanceof ForeignKeyCheckError)) throw err
        res = await attempt(new Set(err.names))
      }
      if (res === null) return { kind: 'cancelled' }
      for (const f of res.folds) this.onFold(f)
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

/** A record written by a build with a newer sync shape than `codec`'s. */
function isNewerShape(rec: RemoteRecord, codec: SyncCodec): boolean {
  return typeof rec.fields.shape === 'number' && rec.fields.shape > codec.shape
}

/**
 * Order the push (8.1 step 2): saves in foreign-key order (series masters
 * before their exceptions), deletions in reverse order (children first),
 * except that each natural-key table's deletions, with its cascade children's,
 * go just ahead of that table's first save, so another device never receives
 * a key's new holder without the old holder's deletion.
 */
export function orderForPush<T extends { table: string; id: string; op: BatchOp; child: boolean }>(items: readonly T[]): T[] {
  const byId = (a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  const saves = items
    .filter((i) => i.op.kind === 'save')
    .sort((a, b) => tableOrder(a.table) - tableOrder(b.table) || Number(a.child) - Number(b.child) || byId(a, b))
  const deletes = items
    .filter((i) => i.op.kind === 'delete')
    .sort((a, b) => tableOrder(b.table) - tableOrder(a.table) || byId(a, b))
  const moved = new Set<T>()
  const out: T[] = []
  for (const table of SYNC_TABLES) {
    const tableSaves = saves.filter((s) => s.table === table)
    if (tableSaves.length === 0) continue
    if (NATURAL_KEY_TABLES.has(table)) {
      const family = new Set([table, ...(CASCADE_CHILDREN[table] ?? [])])
      for (const d of deletes) {
        if (!moved.has(d) && family.has(d.table)) {
          out.push(d)
          moved.add(d)
        }
      }
    }
    out.push(...tableSaves)
  }
  for (const d of deletes) if (!moved.has(d)) out.push(d)
  return out
}

export { META_NAME }
