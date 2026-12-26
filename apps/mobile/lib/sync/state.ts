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
import { recordName, SYNC_TABLES } from './codec'
import { seriesVersion, type SeriesVersion } from './series'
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
  /** Changes that wait until another device's Replace is done (8.1 step 2, #413), as of the last push: not in the two counts above. */
  replaceWaiting?: number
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
  /** This device's own upload ended, and it has not looked at the zone since (8.11 rule 3). */
  afterUpload?: boolean
}

export async function readTokens(d: Driver): Promise<StoredTokens> {
  const t = await kvReadJson<Partial<StoredTokens>>(d, KV_KEYS.syncTokens)
  return { zone: t?.zone ?? null, db: t?.db ?? null, ...(t?.afterUpload === true ? { afterUpload: true } : {}) }
}

/** The resumable upload marker (8.1 step 6, 11.2). */
export interface UploadMarker {
  mode: 'first' | 'replace'
  /**
   * What an upload in the mode 'replace' is for the person, when it is not a Replace (7.2 step 4, #432): this device's
   * first upload, which goes on after it stopped, or a merge, which deletes only what was deleted here.
   */
  how?: 'first' | 'merge'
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
  /** Replace: records stay in the zone that this device lacks, so the pull after it reads the whole zone (11.2, #413). */
  wholeFetch?: boolean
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
  /** Per pantry item in `folds`, the name key the two were merged under: the row it lost to may be renamed since (#413). */
  keys: Record<string, string>
}

/**
 * Whether a noted deletion became a person's: they deleted the row this one lost its key to, so they emptied that
 * place themselves. `deleting`: whether a row's pending change is a deletion.
 */
export function decidedByPerson(f: FollowedDeletions, name: string, deleting: (name: string) => boolean): boolean {
  const winner = f.folds[name]
  return winner !== undefined && f.rows[winner] === undefined && deleting(winner)
}

/** A pending change as change_log has it. */
export interface LogEntry {
  table_name: string
  row_id: string
  op: string
}

/** The tables a table references: through ON DELETE CASCADE, or through ON DELETE SET NULL. */
export type ReferencedTables = (table: string, on: 'cascade' | 'setNull') => Promise<readonly string[]>

/**
 * The rows that `name` can have gone with, when a person here deleted one of them and the cascade took `name`. A delete
 * logs a row before the parent it went with, so they are the deletions right after its own, of a table it can go with,
 * directly or through another such row. An edit between them of a row that can have a reference to one of them, which the
 * delete clears before or after that row's own entry, belongs to the same delete.
 */
async function goneWith(log: readonly LogEntry[], name: string, tables: ReferencedTables): Promise<string[]> {
  let at = log.length - 1
  while (at >= 0 && !(log[at].op === 'D' && `${log[at].table_name}:${log[at].row_id}` === name)) at--
  if (at < 0) return []
  const above = new Set(await tables(log[at].table_name, 'cascade'))
  const deleted = new Set([log[at].table_name])
  const out: string[] = []
  for (const e of log.slice(at + 1)) {
    if (e.op !== 'D') {
      if (e.op === 'U' && (await tables(e.table_name, 'setNull')).some((t) => deleted.has(t) || above.has(t))) continue
      break
    }
    deleted.add(e.table_name)
    if (!above.has(e.table_name)) continue
    out.push(`${e.table_name}:${e.row_id}`)
    for (const t of await tables(e.table_name, 'cascade')) above.add(t)
  }
  return out
}

/**
 * Settle the notes of rows whose winner a person here deleted, before that deletion leaves the log (`done`: sent, or
 * received from elsewhere too), which alone said so. When the person deleted the winner itself, the other deletion is
 * theirs as well, and its note goes (#411). When the winner may have gone with a parent they deleted, the row that lost
 * would have gone with that parent too: it is noted like the rest of that run, so it comes back if a Replace brings
 * back the parent its own version names, and stays deleted otherwise (#413). `log`: change_log in order.
 */
export async function settleDecidedByPerson(
  f: FollowedDeletions,
  done: (winner: string) => boolean,
  log: () => Promise<readonly LogEntry[]>,
  tables: ReferencedTables
): Promise<boolean> {
  const theirs = Object.keys(f.folds).filter((name) => decidedByPerson(f, name, done))
  if (theirs.length === 0) return false
  const entries = await log()
  for (const name of theirs) {
    const parents = await goneWith(entries, f.folds[name], tables)
    delete f.folds[name]
    delete f.keys[name]
    if (parents.length === 0) {
      delete f.rows[name]
      continue
    }
    const run = parents[parents.length - 1]
    f.rows[name] = run
    f.runs[run] = [...new Set([...(f.runs[run] ?? []), ...parents])]
  }
  return true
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
    return { rows: {}, runs: {}, folds: {}, keys: {} }
  }
  // Absent in the notes of a build before #411, and when no noted row lost a key.
  const strings = (x: unknown) => (isPlain(x) ? Object.fromEntries(Object.entries(x).filter((e): e is [string, string] => typeof e[1] === 'string')) : {})
  // `keys` is absent in the notes of a build before #413 too.
  return { rows: v.rows as Record<string, string>, runs: v.runs as Record<string, string[]>, folds: strings(v.folds), keys: strings(v.keys) }
}

/** Store the notes, without the runs no noted row is in; the key goes with the last row. */
export async function writeFollowedDeletions(d: Driver, f: FollowedDeletions): Promise<void> {
  const used = new Set(Object.values(f.rows))
  const runs = Object.fromEntries(Object.entries(f.runs).filter(([run]) => used.has(run)))
  const folds = Object.fromEntries(Object.entries(f.folds).filter(([name]) => name in f.rows))
  const keys = Object.fromEntries(Object.entries(f.keys).filter(([name]) => name in folds))
  if (used.size === 0) await kvDelete(d, KV_KEYS.syncFollowedDeletions)
  else await kvWriteJson(d, KV_KEYS.syncFollowedDeletions, { rows: f.rows, runs, ...(Object.keys(folds).length > 0 ? { folds } : {}), ...(Object.keys(keys).length > 0 ? { keys } : {}) })
}

/** What waits for another device's Replace is sent after this long without a sign of life from it (8.1 step 2, #413). */
export const REPLACE_HOLD_MS = 24 * 60 * 60_000
/** The most one interval between two fetches adds to that: a clock that jumps ahead, or a long time offline, does not end the wait. */
export const REPLACE_HOLD_STEP_MS = REPLACE_HOLD_MS / 2
/** And after this long whatever its signs of life: a Replace that fails in every run gives them for ever (#433). */
export const REPLACE_LIMIT_MS = 7 * REPLACE_HOLD_MS

/** kv sync.replacing: another device's Replace that is not done, as this device's fetches saw it (8.1 step 2, #413). */
interface ReplacingState {
  /**
   * The change tag of the Meta record, which the server gives it with every save. The replacing device saves it (its
   * heartbeat) while it runs and whenever it goes on, so another tag is a sign of life. Null: not known yet.
   */
  tag: string | null
  /** How long this device has waited since that tag, in ms, on its own clock. */
  waited: number
  /** Its clock at the last fetch, ms since the epoch. */
  at: number
  /** How long it has waited since the first tag, measured in the same way. */
  total: number
}

/** Whether nothing waits for the Replace any more. */
const waitOver = (s: ReplacingState) => s.waited >= REPLACE_HOLD_MS || s.total >= REPLACE_LIMIT_MS

async function readReplacing(d: Driver): Promise<ReplacingState | 'started' | null> {
  if ((await kvRead(d, KV_KEYS.syncReplacing)) === null) return null
  const v = await kvReadJson<unknown>(d, KV_KEYS.syncReplacing)
  // '1' in a build before #413: the wait starts now.
  if (!isPlain(v) || typeof v.waited !== 'number' || typeof v.at !== 'number') return 'started'
  return { tag: typeof v.tag === 'string' ? v.tag : null, waited: v.waited, at: v.at, total: typeof v.total === 'number' ? v.total : v.waited }
}

/** Whether changes still wait here for another device's Replace. */
export async function waitsForReplace(d: Driver): Promise<boolean> {
  const cur = await readReplacing(d)
  return cur === 'started' || (cur !== null && !waitOver(cur))
}

/**
 * Note what a fetch of the zone's change feed says about a Replace on another device: `meta`, when the feed had it.
 * Returns true when the wait for it ended with this fetch, because the time was up. `whole`: the fetch read the whole
 * zone, which has the Meta record also when nobody saved it since.
 *
 * No clock but this device's own is used, and only the time between two of its fetches, so a wrong clock on either side
 * does not matter. CloudKit gives a record's save time but not the server's time now, so there is no server time to
 * measure this with.
 */
export async function noteReplacing(d: Driver, meta: { ready: 0 | 1; tag: string | null } | null, now: number, whole: boolean): Promise<boolean> {
  if (meta?.ready === 1) {
    await kvDelete(d, KV_KEYS.syncReplacing)
    return false
  }
  const cur = await readReplacing(d)
  if (!meta && cur === null) return false
  if (cur === null || cur === 'started') {
    await kvWriteJson(d, KV_KEYS.syncReplacing, { tag: meta?.tag ?? null, waited: 0, at: now, total: 0 } satisfies ReplacingState)
    return false
  }
  const signOfLife = !!meta && (cur.tag === null ? !whole : meta.tag !== cur.tag)
  const silent = cur.waited >= REPLACE_HOLD_MS
  if (silent && !signOfLife && cur.tag !== null) return false
  const step = Math.min(Math.max(now - cur.at, 0), REPLACE_HOLD_STEP_MS)
  const next: ReplacingState = {
    tag: signOfLife ? meta.tag : (cur.tag ?? meta?.tag ?? null),
    waited: signOfLife ? 0 : Math.min(cur.waited + step, REPLACE_HOLD_MS),
    at: now,
    // One that goes on after a day of silence is waited for as if it were new.
    total: signOfLife && silent ? 0 : Math.min(cur.total + step, REPLACE_LIMIT_MS),
  }
  await kvWriteJson(d, KV_KEYS.syncReplacing, next)
  return !waitOver(cur) && waitOver(next)
}

/**
 * kv sync.replaceZone: the zone as this device's Replace found it when it was chosen (11.2, #413). A Replace can stop
 * and go on days later. What others added or changed in between stays, so it deletes only what was there then.
 */
export interface ReplaceZone {
  /** The records this device did not have, with their change tags. */
  lacked: Record<string, string>
  /** The records it had, with their change tags, and its pantry items that had been in iCloud and were gone (''). */
  had: Record<string, string>
}

/** Another device's upload counts as stopped after this long without a heartbeat (7.2 step 4). */
export const STALE_UPLOAD_MS = 10 * 60_000

/**
 * Whether another device's unfinished upload, whose Meta record has this change tag now, stopped (7.2 step 4, #434): its
 * tag, which every heartbeat changes, has been the same for 10 minutes. Only this device's own clock is used, between
 * two looks a person asked for, so the first look never answers yes. A clock that went back starts again.
 */
export async function uploadStopped(d: Driver, tag: string, now: number): Promise<boolean> {
  const seen = await kvReadJson<unknown>(d, KV_KEYS.syncUploadSeen)
  if (isPlain(seen) && seen.tag === tag && typeof seen.at === 'number' && seen.at <= now) return now - seen.at >= STALE_UPLOAD_MS
  await kvWriteJson(d, KV_KEYS.syncUploadSeen, { tag, at: now })
  return false
}

/**
 * Whether the upload in iCloud that names this device, with this `Meta.heartbeatAt`, is its first upload (7.2 step 4,
 * #432). Nobody else has that household, so it can go on without a question. `Meta` does not say what kind of upload it
 * is, so this device notes each heartbeat of a first upload before it sends it. Any other upload leaves a heartbeat that
 * is not noted, and so does one of a build before this note, or of an app that was erased since: those are asked about.
 */
export async function isFirstUpload(d: Driver, heartbeatAt: string): Promise<boolean> {
  const v = await kvReadJson<unknown>(d, KV_KEYS.firstUpload)
  return Array.isArray(v) && v.includes(heartbeatAt)
}

/** Note the heartbeats a first upload may have left in iCloud: the one that is there, and the one about to be sent. */
export const noteFirstUpload = (d: Driver, heartbeats: readonly string[]) => kvWriteJson(d, KV_KEYS.firstUpload, heartbeats)

/** Null for a Replace that a build before #413 started. */
export async function readReplaceZone(d: Driver): Promise<ReplaceZone | null> {
  const v = await kvReadJson<unknown>(d, KV_KEYS.syncReplaceZone)
  if (!isPlain(v) || !isPlain(v.lacked) || !isPlain(v.had)) return null
  return { lacked: v.lacked as Record<string, string>, had: v.had as Record<string, string> }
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

/** Per series, what its last version in iCloud that this device knew had (sync.seriesBase, 8.11 rule 1). An entry not of its shape is left out. */
export async function readSeriesBase(d: Driver): Promise<Record<string, SeriesVersion>> {
  const v = await kvReadJson<unknown>(d, KV_KEYS.syncSeriesBase)
  return Object.fromEntries(
    Object.entries(isPlain(v) ? v : {}).filter(
      (e): e is [string, SeriesVersion] =>
        isPlain(e[1]) && typeof e[1].rule === 'string' && typeof e[1].start === 'string' && Array.isArray(e[1].exdates) && e[1].exdates.every((x) => typeof x === 'string')
    )
  )
}

/**
 * Keep sync.seriesBase in step: `inCloud` are versions of events rows that this device just applied, resolved a conflict
 * with, saved or could not replace, by id. Except while an upload runs, a series without a pending entry is here as iCloud
 * has it, which also fills in what a device that synced before the key lacks.
 */
export async function noteSeriesBase(d: Driver, inCloud: ReadonlyMap<string, SeriesVersion | null>, uploading = false): Promise<void> {
  const base = await readSeriesBase(d)
  const pending = new Set((await d.all<{ row_id: string }>(`SELECT DISTINCT row_id FROM change_log WHERE table_name = 'events'`)).map((r) => r.row_id))
  const now: Record<string, SeriesVersion> = {}
  for (const row of await d.all<{ id: string; recurrence_rule: string; start_time: string; exdates: string }>(
    'SELECT id, recurrence_rule, start_time, exdates FROM events WHERE recurrence_rule IS NOT NULL ORDER BY id'
  )) {
    const version = !uploading && !pending.has(row.id) ? seriesVersion(row) : inCloud.has(row.id) ? inCloud.get(row.id) : base[row.id]
    if (version) now[row.id] = version
  }
  // One deleted here, until iCloud knows: another device can have changed it meanwhile.
  for (const id of Object.keys(base)) if (pending.has(id)) now[id] ??= base[id]
  if (JSON.stringify(now) === JSON.stringify(base)) return
  if (Object.keys(now).length === 0) await kvDelete(d, KV_KEYS.syncSeriesBase)
  else await kvWriteJson(d, KV_KEYS.syncSeriesBase, now)
}

export async function isSyncEnabled(d: Driver): Promise<boolean> {
  return (await kvRead(d, KV_KEYS.syncEnabled)) === '1'
}

/** Drop the deletions a Replace that has not finished logged for the push, of records this device never had (11.2 step 4). */
export async function dropReplaceDeletions(t: Driver, { lacked }: ReplaceZone, high: number): Promise<void> {
  if (Object.keys(lacked).length === 0) return
  for (const r of await t.all<{ seq: number; table_name: string; row_id: string }>(`SELECT seq, table_name, row_id FROM change_log WHERE op = 'D' AND seq > ?`, [high])) {
    if (recordName(r.table_name, r.row_id) in lacked) await t.run('DELETE FROM change_log WHERE seq = ?', [r.seq])
  }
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
 *
 * A Replace that has not finished can have logged deletions of records that
 * this device never had, for the push to send later (11.2 step 4). They go with
 * it: a later merge would take them for a person's (7.2 step 4, #432).
 */
export async function turnOffSync(d: Driver, opts: { notice?: OffNotice; epoch?: string } = {}): Promise<boolean> {
  return d.tx(async (t) => {
    if (opts.epoch !== undefined && (await currentEpoch(t)) !== opts.epoch) return false
    const marker = await readUploadMarker(t)
    const found = await readReplaceZone(t)
    if (marker && found) await dropReplaceDeletions(t, found, marker.high)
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
