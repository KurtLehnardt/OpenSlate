/**
 * Household sync state kept on this device: the `sync.*` kv keys (spec 14.4),
 * the sync epoch (8.10), turning sync off (11.1) and the status the Household
 * sharing screen reads.
 *
 * kv is read and written with plain SQL here, not through lib/db/kv.ts, so the
 * engine does not import expo-secure-store: sync never reads or writes
 * SECURE_KEYS (section 10).
 */
import type { Driver } from '../db/driver'
import { KV_KEYS, type KvKey } from '../db/kv-keys'
import { generateId } from '../utils'
import { SYNC_TABLES } from './codec'
import type { Scope, ZoneRef } from './types'

export async function kvRead(d: Driver, key: KvKey): Promise<string | null> {
  const row = await d.get<{ value: string | null }>('SELECT value FROM kv WHERE key = ?', [key])
  return row?.value ?? null
}

export async function kvWrite(d: Driver, key: KvKey, value: string): Promise<void> {
  await d.run(
    'INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE kv.value IS NOT excluded.value',
    [key, value]
  )
}

export async function kvDelete(d: Driver, key: KvKey): Promise<void> {
  await d.run('DELETE FROM kv WHERE key = ?', [key])
}

export async function kvReadJson<T>(d: Driver, key: KvKey): Promise<T | null> {
  const raw = await kvRead(d, key)
  if (raw === null) return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

export const kvWriteJson = (d: Driver, key: KvKey, value: unknown) => kvWrite(d, key, JSON.stringify(value))

/** Why sync is paused on this device (spec 14.4 sync.status). */
export type PauseReason =
  | 'newer_shape'
  | 'account_changed'
  | 'quota'
  | 'household_mismatch'
  | 'needs_verification'
  | 'permission'
  /** CloudKit keeps refusing a deletion for good (8.1 step 3); sync.status.pausedRecord names it. */
  | 'deletion_refused'

/**
 * Why sync was turned off without the person asking, shown by the screen until
 * dismissed: the zone is gone or another device took over this device's upload
 * (the engine, 8.9), or this database was copied from another device by an iOS
 * restore or migration (the runtime, ./runtime.ts, #279 F12).
 */
export type OffNotice = 'zone_gone' | 'upload_taken_over' | 'device_copied'

export interface SyncStatus {
  lastSuccessAt: string | null
  /** The last error code, or null after a successful cycle. */
  lastError: string | null
  paused: PauseReason | null
  /**
   * The app build that recorded `paused`. A first upload or Replace paused for
   * a newer shape is not run again on the same build (8.1 step 6, 11.2).
   */
  pausedBuild?: string | null
  /** The record a pause is about ('deletion_refused'). */
  pausedRecord?: string | null
  /** Records held in quarantine on this device. */
  quarantined: number
  /** Local changes CloudKit refuses for good (sync.heldBack). */
  heldBack: number
  /**
   * The record names (`<table>:<row id>`) of the first HELD_BACK_NAMED of them, oldest first, so
   * the screen can name each one (#342). Names only: the screen reads a title from the row on
   * this device when it shows it, and nothing of the row's contents is kept here.
   */
  heldBackRecords?: string[]
  /** Saves that wait for a held-back change (8.1 step 3), as of the last push; the screen shows them. */
  savesWaiting?: number
  /** Deletions that wait for a held-back change (8.1 step 3), as of the last push. */
  deletionsWaiting?: number
  /** When the cycle should not run again before (rate limits, backoff), ISO. */
  retryAt?: string | null
  /** When tombstones were last compacted (at most once a day), ISO. */
  compactedAt?: string | null
  /** Set when the engine turned sync off by itself (the zone is gone, another device took over the upload). */
  notice?: OffNotice | null
  /**
   * The owner's device found the household's share public (another build or device made
   * it so) and set it back to none, at this time (ISO); the screen warns until dismissed
   * (7.3 step 1, phase 4).
   */
  shareReset?: string | null
}

export const EMPTY_STATUS: SyncStatus = { lastSuccessAt: null, lastError: null, paused: null, quarantined: 0, heldBack: 0 }

/**
 * The longest wait honoured, from CloudKit's retryAfterSeconds or from the backoff (8.8). The
 * engine caps sync.status.retryAt at this when it writes it, so a retryAt further ahead can only
 * mean the device clock was moved back afterwards; the scheduler then ignores it (#331 item 2).
 */
export const MAX_RETRY_WAIT_MS = 60 * 60_000

export async function readStatus(d: Driver): Promise<SyncStatus> {
  return { ...EMPTY_STATUS, ...((await kvReadJson<Partial<SyncStatus>>(d, KV_KEYS.syncStatus)) ?? {}) }
}

export async function writeStatus(d: Driver, patch: Partial<SyncStatus>): Promise<SyncStatus> {
  const next = { ...(await readStatus(d)), ...patch }
  // pausedRecord belongs to a deletion_refused pause only.
  if (next.paused !== 'deletion_refused' && next.pausedRecord) next.pausedRecord = null
  await kvWriteJson(d, KV_KEYS.syncStatus, next)
  return next
}

/** The zone this device syncs, as kept in sync.zone. */
export interface StoredZone extends ZoneRef {
  scope: Scope
}

export const readZone = (d: Driver) => kvReadJson<StoredZone>(d, KV_KEYS.syncZone)

export interface StoredTokens {
  zone: string | null
  db: string | null
}

export async function readTokens(d: Driver): Promise<StoredTokens> {
  const t = await kvReadJson<Partial<StoredTokens>>(d, KV_KEYS.syncTokens)
  return { zone: t?.zone ?? null, db: t?.db ?? null }
}

/** The resumable upload marker (8.1 step 6, 11.2). */
export interface UploadMarker {
  mode: 'first' | 'replace'
  /** change_log high-water mark when the upload started; entries at or below it are deleted at the end. */
  high: number
  /** The table the upload has reached (null: not started). */
  table: string | null
  /** The sort key of the last row uploaded in `table` (null: none yet). */
  afterId: string | null
  /** Natural-key tables whose rows that hold a key wait for a held-back row of the zone (Replace, 8.1 step 3). */
  waitTables?: string[]
  /**
   * The sync shape of the build that started the upload (phase 5). Absent: a build before shape 3, whose Replace
   * question did not name photos, so a Replace resumed on a later build never deletes albums or media from the zone.
   */
  shape?: number
}

export const readUploadMarker = (d: Driver) => kvReadJson<UploadMarker>(d, KV_KEYS.syncUpload)

export interface HeldBackEntry {
  /** change_log seq of the entry that was held back; a newer entry tries again. */
  seq: number
  code: string
  /** The app build that held it back; a new build tries again. */
  build: string
}

export async function readHeldBack(d: Driver): Promise<Record<string, HeldBackEntry>> {
  return (await kvReadJson<Record<string, HeldBackEntry>>(d, KV_KEYS.syncHeldBack)) ?? {}
}

/**
 * The rows this device cannot send now: those CloudKit refused (sync.heldBack), and new ones that wait for such a row
 * (sync.waitingRows). One that is not in iCloud does not take the place of a row that is (8.5, #422).
 */
export async function readKeptBack(d: Driver): Promise<Set<string>> {
  const waiting = await kvReadJson<unknown>(d, KV_KEYS.syncWaitingRows)
  return new Set([...Object.keys(await readHeldBack(d)), ...(Array.isArray(waiting) ? waiting.filter((n): n is string => typeof n === 'string') : [])])
}

/** How many held-back records sync.status names (the screen shows a few and counts the rest). */
export const HELD_BACK_NAMED = 10

/** The record names sync.status keeps of the held-back records: the first HELD_BACK_NAMED, oldest entry first. */
export function heldBackRecords(hb: Readonly<Record<string, HeldBackEntry>>): string[] {
  return Object.keys(hb)
    .sort((a, b) => hb[a].seq - hb[b].seq || (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, HELD_BACK_NAMED)
}

/** Stamps kept per record in sync.inflight (a few sends of one row whose acknowledgements were lost). */
const INFLIGHT_PER_RECORD = 4

export async function readInflight(d: Driver): Promise<Record<string, string[]>> {
  return (await kvReadJson<Record<string, string[]>>(d, KV_KEYS.syncInflight)) ?? {}
}

/** Record the stamps of saves about to be sent (8.3 rule 4), before the request. */
export async function addInflight(d: Driver, sends: readonly { name: string; stamp: string }[]): Promise<void> {
  if (sends.length === 0) return
  const inflight = await readInflight(d)
  for (const { name, stamp } of sends) {
    const list = (inflight[name] ?? []).filter((s) => s !== stamp)
    list.push(stamp)
    inflight[name] = list.slice(-INFLIGHT_PER_RECORD)
  }
  await kvWriteJson(d, KV_KEYS.syncInflight, inflight)
}

/**
 * Forget every send of these records: acknowledged (the save carried the change tag this
 * device knew, so no earlier send of it can be in the cloud any more), or nothing pending
 * for them any more.
 */
export async function clearInflight(d: Driver, names: Iterable<string>): Promise<void> {
  const inflight = await readInflight(d)
  let changed = false
  for (const name of names) {
    if (!(name in inflight)) continue
    delete inflight[name]
    changed = true
  }
  if (!changed) return
  if (Object.keys(inflight).length === 0) await kvDelete(d, KV_KEYS.syncInflight)
  else await kvWriteJson(d, KV_KEYS.syncInflight, inflight)
}

/**
 * Forget these sends only, by record and stamp: the request certainly did not save them.
 * Another stamp of the record stays (an earlier send whose answer never came may be in the cloud).
 */
export async function forgetSends(d: Driver, sends: readonly { name: string; stamp: string }[]): Promise<void> {
  if (sends.length === 0) return
  const inflight = await readInflight(d)
  let changed = false
  for (const { name, stamp } of sends) {
    const list = inflight[name]
    if (!list?.includes(stamp)) continue
    const rest = list.filter((s) => s !== stamp)
    if (rest.length > 0) inflight[name] = rest
    else delete inflight[name]
    changed = true
  }
  if (!changed) return
  if (Object.keys(inflight).length === 0) await kvDelete(d, KV_KEYS.syncInflight)
  else await kvWriteJson(d, KV_KEYS.syncInflight, inflight)
}

/** A deletion CloudKit refused for good, counted across cycles (8.1 step 3). */
export interface RefusedDeletion {
  name: string
  code: string
  /** Cycles that sent it and had it refused. */
  cycles: number
  /** The app build that first saw it refused. */
  build: string
}

/** Rows whose pending deletion this device derived: from a parent's (8.4, #407), or from a lost key or fold (8.5, #411). */
export interface FollowedDeletions {
  /**
   * Per record name, '' when this device logged the deletion itself while applying, so that it certainly
   * was derived; otherwise the name of its run (below), when a person here deleted the parent, and may have
   * deleted the row on its own just before.
   */
  rows: Record<string, string>
  /**
   * Per run (named after the parent whose deletion ended it), the rows deleted in it that other rows can go
   * with. A row of the run followed if its version goes with one of them. They are kept as long as a row of
   * the run is noted, whatever became of them: a Replace can bring a parent back in an earlier pull than its child.
   */
  runs: Record<string, string[]>
  /** Per row of `rows` that lost a natural key or a fold, the row it lost to. */
  folds: Record<string, string>
}

/**
 * Whether a noted deletion became a person's: they deleted the row this one lost its key to, so they emptied that
 * place themselves. `deleting`: whether a row's pending change is a deletion.
 */
export function decidedByPerson(f: FollowedDeletions, name: string, deleting: (name: string) => boolean): boolean {
  const winner = f.folds[name]
  return winner !== undefined && f.rows[winner] === undefined && deleting(winner)
}

/**
 * Drop the notes of rows whose winner a person here deleted, once that deletion is no longer pending (`done`: sent, or
 * received from elsewhere too): the other deletion is theirs as well, and only the pending one said so (#411).
 */
export function dropDecidedByPerson(f: FollowedDeletions, done: (winner: string) => boolean): boolean {
  const theirs = Object.keys(f.folds).filter((name) => decidedByPerson(f, name, done))
  for (const name of theirs) {
    delete f.rows[name]
    delete f.folds[name]
  }
  return theirs.length > 0
}

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The notes, or none when the stored value is not of that shape. */
export async function readFollowedDeletions(d: Driver): Promise<FollowedDeletions> {
  const v = await kvReadJson<unknown>(d, KV_KEYS.syncFollowedDeletions)
  if (
    !isPlain(v) ||
    !isPlain(v.rows) ||
    !isPlain(v.runs) ||
    !Object.values(v.rows).every((run) => typeof run === 'string') ||
    !Object.values(v.runs).every((names) => Array.isArray(names) && names.every((n) => typeof n === 'string'))
  ) {
    return { rows: {}, runs: {}, folds: {} }
  }
  // Absent in the notes of a build before #411, and when no noted row lost a key.
  const folds = isPlain(v.folds) ? Object.fromEntries(Object.entries(v.folds).filter((e): e is [string, string] => typeof e[1] === 'string')) : {}
  return { rows: v.rows as Record<string, string>, runs: v.runs as Record<string, string[]>, folds }
}

/** Store the notes, without the runs no noted row is in; the key goes with the last row. */
export async function writeFollowedDeletions(d: Driver, f: FollowedDeletions): Promise<void> {
  const used = new Set(Object.values(f.rows))
  const runs = Object.fromEntries(Object.entries(f.runs).filter(([run]) => used.has(run)))
  const folds = Object.fromEntries(Object.entries(f.folds).filter(([name]) => name in f.rows))
  if (used.size === 0) await kvDelete(d, KV_KEYS.syncFollowedDeletions)
  else await kvWriteJson(d, KV_KEYS.syncFollowedDeletions, { rows: f.rows, runs, ...(Object.keys(folds).length > 0 ? { folds } : {}) })
}

/**
 * The rows this device's Replace could not put in iCloud (8.4, #411): CloudKit refused the row, or one it waits for,
 * and iCloud has no version of it, or had one that was deleted elsewhere with a parent the Replace brought back. A
 * deletion of such a row, or of one that goes with it, came from its missing parent, and does not remove it here.
 */
export async function readReplaceLeft(d: Driver): Promise<Set<string>> {
  const v = await kvReadJson<unknown>(d, KV_KEYS.syncReplaceLeft)
  return new Set(Array.isArray(v) ? v.filter((n): n is string => typeof n === 'string') : [])
}

export async function writeReplaceLeft(d: Driver, names: ReadonlySet<string>): Promise<void> {
  if (names.size === 0) await kvDelete(d, KV_KEYS.syncReplaceLeft)
  else await kvWriteJson(d, KV_KEYS.syncReplaceLeft, [...names].sort())
}

/** Per override, the master its version in iCloud names (sync.overrideMasters, 8.1 step 3, #405); null when not known. */
export async function readOverrideMasters(d: Driver): Promise<Record<string, string> | null> {
  const v = await kvReadJson<unknown>(d, KV_KEYS.syncOverrideMasters)
  return isPlain(v) && Object.values(v).every((m) => typeof m === 'string') ? (v as Record<string, string>) : null
}

/** What iCloud has of some events records now: the master each names, or null (none, or the record is gone). */
export type OverrideVersions = ReadonlyMap<string, string | null>

/**
 * Keep sync.overrideMasters in step with the versions this device just saw or saved. `whole`: they are the whole zone.
 * Without it, a device that does not have the key keeps doing without it until it reads the whole zone.
 */
export async function noteOverrideMasters(d: Driver, versions: OverrideVersions, whole = false): Promise<void> {
  if (versions.size === 0 && !whole) return
  const masters = whole ? {} : await readOverrideMasters(d)
  if (!masters) return
  for (const [name, master] of versions) {
    if (master === null) delete masters[name]
    else masters[name] = master
  }
  await kvWriteJson(d, KV_KEYS.syncOverrideMasters, masters)
}

export async function isSyncEnabled(d: Driver): Promise<boolean> {
  return (await kvRead(d, KV_KEYS.syncEnabled)) === '1'
}

/** The kv keys that only exist while this device syncs, uploads or joins (a notice in sync.status is not one). */
const SESSION_KEYS = [KV_KEYS.syncEnabled, KV_KEYS.syncEpoch, KV_KEYS.syncZone, KV_KEYS.syncTokens, KV_KEYS.syncUpload, KV_KEYS.syncJoin]

/**
 * Whether this database holds household sync state: a sync session's kv keys, or
 * rows in sync_records or sync_quarantine. A database with sync state whose device
 * marker is missing from this device's Keychain was copied from another device
 * (./runtime.ts, #279 F12). A notice left in sync.status after a turn-off is not
 * sync state.
 */
export async function hasSyncState(d: Driver): Promise<boolean> {
  const kv = await d.get<{ n: number }>(`SELECT count(*) AS n FROM kv WHERE key IN (${SESSION_KEYS.map(() => '?').join(', ')})`, SESSION_KEYS)
  if ((kv?.n ?? 0) > 0) return true
  const rows = await d.get<{ n: number }>('SELECT (SELECT count(*) FROM sync_records) + (SELECT count(*) FROM sync_quarantine) AS n')
  return (rows?.n ?? 0) > 0
}

/** A random value for sync.epoch and sync.join. */
export const newEpoch = (): string => generateId()

/** Thrown inside a cycle when sync was turned off, erased or joined meanwhile (8.10). */
export class EpochChangedError extends Error {
  constructor() {
    super('sync was turned off, erased or replaced while a sync cycle ran')
    this.name = 'EpochChangedError'
  }
}

/** The epoch a cycle runs under, or null when sync is off. */
export async function currentEpoch(d: Driver): Promise<string | null> {
  const rows = await d.all<{ key: string; value: string | null }>('SELECT key, value FROM kv WHERE key IN (?, ?)', [
    KV_KEYS.syncEnabled,
    KV_KEYS.syncEpoch,
  ])
  const get = (k: string) => rows.find((r) => r.key === k)?.value ?? null
  return get(KV_KEYS.syncEnabled) === '1' ? get(KV_KEYS.syncEpoch) : null
}

/** Throws EpochChangedError unless sync is still on under `epoch`. Call first in every cycle transaction. */
export async function assertEpoch(d: Driver, epoch: string): Promise<void> {
  if ((await currentEpoch(d)) !== epoch) throw new EpochChangedError()
}

/**
 * Turn sync off on this device (11.1): delete every `sync.*` kv key, and the
 * rows of sync_records and sync_quarantine, in one transaction. Local data is
 * never deleted, and change_log keeps recording. The epoch goes with the keys,
 * so a cycle in flight writes nothing more (8.10). With `notice` (the engine
 * turned sync off by itself, 8.9) sync.status keeps that notice for the screen.
 *
 * With `epoch` (the engine turning sync off from inside a cycle), nothing
 * happens unless sync is still on under that epoch, checked inside the same
 * transaction: a join or a new turn-on that committed meanwhile is never turned
 * off by a cycle of the session it replaced. Returns whether sync was turned off.
 */
export async function turnOffSync(d: Driver, opts: { notice?: OffNotice; epoch?: string } = {}): Promise<boolean> {
  return d.tx(async (t) => {
    if (opts.epoch !== undefined && (await currentEpoch(t)) !== opts.epoch) return false
    await t.run(`DELETE FROM kv WHERE key LIKE 'sync.%'`)
    await t.run('DELETE FROM sync_records')
    await t.run('DELETE FROM sync_quarantine')
    await t.run('DELETE FROM sync_files')
    if (opts.notice) await kvWriteJson(t, KV_KEYS.syncStatus, { ...EMPTY_STATUS, notice: opts.notice })
    return true
  })
}

/** Row pairs per DELETE in deleteLogEntries (two bound values each). */
const LOG_DELETE_CHUNK = 300

/**
 * Delete the change_log entries of these rows in one seq range: `upTo` (seq <=)
 * or `above` (seq >). change_log has no index on (table_name, row_id), so one
 * statement per row would scan the range once per row; this scans it once per
 * chunk of rows.
 */
export async function deleteLogEntries(
  d: Driver,
  rows: readonly { table: string; id: string }[],
  range: { upTo: number } | { above: number }
): Promise<void> {
  const seen = new Set<string>()
  const unique = rows.filter((r) => {
    const k = `${r.table}\u0001${r.id}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  const [cond, bound] = 'upTo' in range ? ['seq <= ?', range.upTo] : ['seq > ?', range.above]
  for (let i = 0; i < unique.length; i += LOG_DELETE_CHUNK) {
    const chunk = unique.slice(i, i + LOG_DELETE_CHUNK)
    await d.run(
      `DELETE FROM change_log WHERE ${cond} AND (table_name, row_id) IN (VALUES ${chunk.map(() => '(?, ?)').join(', ')})`,
      [bound, ...chunk.flatMap((r) => [r.table, r.id])]
    )
  }
}

/** Cancel a running join (12.4): its transaction then sees another token and writes nothing. */
export async function cancelJoin(d: Driver): Promise<void> {
  await kvDelete(d, KV_KEYS.syncJoin)
}

const syncTableList = () => SYNC_TABLES.map(() => '?').join(', ')

/**
 * Local changes that have not reached iCloud: rows of the synced tables with
 * an entry in change_log ("12 changes on this device have not been sent", 11.1).
 */
export async function pendingChangeCount(d: Driver): Promise<number> {
  const row = await d.get<{ n: number }>(
    `SELECT count(*) AS n FROM (SELECT DISTINCT table_name, row_id FROM change_log WHERE table_name IN (${syncTableList()}))`,
    SYNC_TABLES
  )
  return row?.n ?? 0
}

/** Tombstones are dropped after this long (8.4; a starting value to tune, section 19). */
export const TOMBSTONE_RETENTION_DAYS = 180

/**
 * Drop tombstones older than TOMBSTONE_RETENTION_DAYS. Run after a successful
 * cycle at most once a day (the engine does), and at every app start by the sync
 * runtime (./runtime.ts) in a build that can sync.
 */
export async function compactTombstones(d: Driver, now: Date): Promise<number> {
  const before = new Date(now.getTime() - TOMBSTONE_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString()
  const { changes } = await d.run('DELETE FROM sync_records WHERE deleted = 1 AND deleted_at < ?', [before])
  return changes
}
