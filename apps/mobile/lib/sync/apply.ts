/**
 * The apply pipeline (docs/specs/household-sync.md 8.2 steps 2 to 6, 8.3 to
 * 8.6): every remote record this device writes goes through it, whether it
 * came from a pull, a push conflict, a full fetch after an expired token
 * (reconcile) or a join.
 *
 * A pull resolves before it writes. Unique keys and references, which SQLite
 * would reject for a whole statement or transaction, are resolved before any
 * row is upserted, on the buffered records and the local rows left after the
 * batch's deletions; a CHECK is caught per row by a savepoint. A UNIQUE
 * failure while writing only means a row of the same batch has not left that
 * key yet: it is tried again, and keys swapped within the batch are parked.
 * A record that cannot be written yet is held in the device-only quarantine,
 * never skipped for good and never turned into a delete.
 *
 * applyBatch runs inside the caller's transaction (which has already checked
 * the sync epoch or the join token) and writes data, bookkeeping and
 * quarantine together, so a crash repeats the whole batch.
 */
import type { Driver, SqlValue } from '../db/driver'
import { KV_KEYS } from '../db/kv-keys'
import { byAge, foldDuplicates, type PantryFields } from '../db/pantry-keys'
import { BackupError, columnsOf, validateRow, type BackupRow, type ColumnInfo } from '../db/row-validator'
import { isSeriesOccurrence, seriesLineage } from '../recurrence'
import { toWallClock } from '../wallclock'
import {
  isSyncTable,
  parseRecordName,
  readRowRecord,
  recordName,
  SYNC_PROTOCOL_VERSION,
  tableOrder,
  upgradeRow,
  type SyncCodec,
} from './codec'
import { decide, keyWinner, NATURAL_KEYS, parkedValue, type Decision, type NaturalKey } from './merge'
import { mergeSeries, noSeriesChanges, seriesVersion, settleSeries, type SeriesRest, type SeriesVersion } from './series'
import { addMs, isStamp, makeStamp, maxIso, stampDevice, stampTime } from './stamps'
import {
  decidedByPerson,
  deleteLogEntries,
  kvDelete,
  kvReadJson,
  kvWriteJson,
  noteSeriesBase,
  readFollowedDeletions,
  readInflight,
  readKeptBack,
  readReplaceLeft,
  readSeriesBase,
  settleDecidedByPerson,
  waitsForReplace,
  writeFollowedDeletions,
  writeReplaceLeft,
  type LogEntry,
  type PauseReason,
} from './state'
import { RECORD_TYPES, type MetaFields, type RemoteRecord } from './types'

export interface ApplyEnv {
  deviceId: string
  codec: SyncCodec
  now: () => Date
  /**
   * An extra per-row rule, for a build stricter than this one (tests play an
   * older build with it): a short reason to refuse the row, or null.
   */
  extraValidate?: (table: string, row: Readonly<BackupRow>) => string | null
  /** Check `invalid` quarantine entries again (the app build or iOS version changed, 8.6). */
  recheckInvalid: boolean
}

export type ApplyMode = 'pull' | 'conflict' | 'reconcile' | 'join'

export interface ApplyInput {
  mode: ApplyMode
  /** `Row` records; other record types are filtered out by the caller. */
  records: readonly RemoteRecord[]
  /** Record names the batch deletes. */
  deletions: readonly string[]
  /** The batch's Meta, when the feed carried it (gate, 8.2 step 2). */
  meta?: MetaFields | null
  /**
   * Pending change_log entries up to this seq count as "pending" and are
   * dropped when the remote version wins. A push conflict passes its `high`
   * (8.1 step 5); a pull drops every entry that existed when it started.
   */
  dropUpTo?: number
  /** join: the households record Meta names; any other households record is quarantined. */
  joinHouseholdId?: string
  /** The first look at the zone after this device's own upload: what it brings can be older than what this device sent (8.11). */
  afterUpload?: boolean
  /** reconcile: every record name in the zone. */
  zoneNames?: ReadonlySet<string>
  /** Records quarantined from the start (a retry after a failed foreign_key_check). */
  forceQuarantine?: ReadonlySet<string>
}

export interface ApplyResult {
  paused: PauseReason | null
  /** Tables whose rows changed, for emit(table) after the commit. */
  touched: string[]
  /** Records written or deletions applied. */
  applied: number
  /** Record names put in (or kept in) quarantine by this batch. */
  quarantined: string[]
  /** Rows deleted by a natural-key collision or a fold (8.5), each with the row it lost to. */
  folds: Fold[]
  /** Overrides whose pending edit won over a version under another master this device could not compare with (8.3, #347). */
  masterChoices: MasterChoice[]
  /**
   * Derived deletions still wait here, and the reason for them may be gone: a Replace is done (8.4, #407, #411), or a
   * row they went with came back (#425). The next pull reads the whole zone, which has the rows that the change feed
   * does not show again.
   */
  refetch?: boolean
}

/**
 * What a pending local edit of an override did with the master of a version it won over, when one of the two
 * masters is not here (8.3, a device that cannot compare takes R's master, #347): `held`, took it and is held
 * without a master while it is not here (sync.detached); `taken`, took it, here, as a row held without its
 * master; `kept`, kept its own master, a split made here that is not in the cloud yet.
 */
export interface MasterChoice {
  name: string
  master: string
  outcome: 'held' | 'taken' | 'kept'
}

/**
 * kv sync.otherMasters, by override (8.3, a move survives, #408): the master its row took when two concurrent
 * versions named two that both held here, the other one, and the override's original start under the other.
 */
interface OtherMaster {
  master: string
  other: string
  start: string
}

export interface Fold {
  table: string
  loser: string
  winner: string
}

/** sync_records entries per SELECT (two bound values each). */
const KNOWN_CHUNK = 300

/** Quarantine detail of a row that waits for another row to give up its natural key (8.5). */
export const KEY_TAKEN_DETAIL = 'waiting for another row to give up its key'

/** Quarantine detail of a media record whose file name another photo here holds, ignoring case (8.5, phase 5). */
export const MEDIA_NAME_TAKEN_DETAIL = 'A photo could not be added: its file name is already used'

/** foreign_key_check found broken references: the caller rolls back and retries once with these quarantined. */
export class ForeignKeyCheckError extends Error {
  readonly names: string[]
  constructor(names: string[]) {
    super(`sync apply left ${names.length} broken reference(s)`)
    this.name = 'ForeignKeyCheckError'
    this.names = names
  }
}

interface Known {
  changeTag: string | null
  systemFields: string | null
  stamp: string
  deleted: boolean
}

interface QuarantineEntry {
  name: string
  table: string
  rowId: string
  reason: 'invalid' | 'parent_unknown'
  detail: string
  shape: number
  stamp: string
  changeTag: string
  systemFields: string
  data: string
  firstSeenAt: string | null
}

interface Candidate {
  rec: RemoteRecord
  firstSeenAt: string | null
}

/** A record that will be written. */
interface Write {
  name: string
  table: string
  id: string
  /** What will be written (folds, sticky merges and the orphan rule change it). */
  row: BackupRow
  /** The row as received (validated and upgraded): echo removal compares with it. */
  received: BackupRow
  /** The local row when the batch decided (null: none): the natural key its write gives up. */
  before: BackupRow | null
  rec: RemoteRecord
  stamp: string
  decision: Decision
  firstSeenAt: string | null
}

interface ForeignKey {
  table: string
  from: string
  on_delete: string
}

const q = (ident: string) => `"${ident}"`

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** The household calendar day of an instant (task_completions fold); the UTC day when the zone is unusable. */
export function householdDay(iso: unknown, tz: string): string {
  const s = typeof iso === 'string' ? iso : ''
  try {
    return toWallClock(new Date(s), tz).slice(0, 10)
  } catch {
    return s.slice(0, 10)
  }
}

/**
 * The gate of 8.2 step 2: nothing is applied and nothing is pushed while a
 * record is of a newer shape or protocol, or belongs to another household.
 */
function gate(input: ApplyInput, localHousehold: string | null, codec: SyncCodec): PauseReason | null {
  if (input.meta && input.meta.proto > SYNC_PROTOCOL_VERSION) return 'newer_shape'
  for (const r of input.records) {
    if (typeof r.fields.shape === 'number' && r.fields.shape > codec.shape) return 'newer_shape'
  }
  if (input.meta && input.meta.householdId !== localHousehold) return 'household_mismatch'
  for (const r of input.records) {
    const p = parseRecordName(r.name)
    if (p?.table === 'households' && p.rowId !== localHousehold) return 'household_mismatch'
  }
  if (localHousehold === null) return null
  const own = recordName('households', localHousehold)
  // A deletion of this device's households row would cascade to every table: never applied.
  if (input.deletions.includes(own)) return 'household_mismatch'
  if (input.mode === 'reconcile' && input.zoneNames && !input.zoneNames.has(own)) return 'household_mismatch'
  return null
}

/**
 * Apply one batch: gate, the conflict rule, validation and quarantine,
 * deletions (a row the batch moves off a deleted row moved first), natural
 * keys, references, the writes, the task_completions fold,
 * foreign_key_check, then echo removal, sync_records and quarantine
 * bookkeeping. Call inside a transaction. Throws ForeignKeyCheckError when
 * the writes left a broken reference (the caller rolls back and retries).
 */
export async function applyBatch(t: Driver, env: ApplyEnv, input: ApplyInput): Promise<ApplyResult> {
  const nowIso = env.now().toISOString()
  const household = await t.get<{ id: string }>('SELECT id FROM households')
  if (input.mode !== 'join') {
    const paused = gate(input, household?.id ?? null, env.codec)
    if (paused) return { paused, touched: [], applied: 0, quarantined: [], folds: [], masterChoices: [] }
  }

  const startSeq = (await t.get<{ s: number }>('SELECT coalesce(max(seq), 0) AS s FROM change_log'))!.s
  const dropUpTo = input.dropUpTo ?? startSeq
  await t.exec('PRAGMA defer_foreign_keys = ON')

  // --- state this batch reads -------------------------------------------------
  // sync_records holds an entry for every synced row, so only the entries this
  // batch looks at are read: its records, its deletions and the quarantine's
  // entries up front, a parent when a reference is resolved. null: no entry.
  const known = new Map<string, Known | null>()
  const loadKnown = async (names: Iterable<string>) => {
    const want: { table: string; rowId: string }[] = []
    for (const name of names) {
      if (known.has(name)) continue
      known.set(name, null)
      const p = parseRecordName(name)
      if (p) want.push(p)
    }
    for (let i = 0; i < want.length; i += KNOWN_CHUNK) {
      const chunk = want.slice(i, i + KNOWN_CHUNK)
      for (const r of await t.all<{
        table_name: string
        row_id: string
        change_tag: string | null
        system_fields: string | null
        stamp: string
        deleted: number
      }>(
        `SELECT table_name, row_id, change_tag, system_fields, stamp, deleted FROM sync_records
          WHERE (table_name, row_id) IN (VALUES ${chunk.map(() => '(?, ?)').join(', ')})`,
        chunk.flatMap((p) => [p.table, p.rowId])
      )) {
        known.set(recordName(r.table_name, r.row_id), {
          changeTag: r.change_tag,
          systemFields: r.system_fields,
          stamp: r.stamp,
          deleted: r.deleted === 1,
        })
      }
    }
  }
  const knownOf = async (name: string): Promise<Known | null> => {
    if (!known.has(name)) await loadKnown([name])
    return known.get(name) ?? null
  }
  const quarantineAtStart = await t.all<{
    record_name: string
    table_name: string
    row_id: string
    reason: string
    shape: number
    stamp: string
    change_tag: string
    system_fields: string
    data: string
    first_seen_at: string
  }>('SELECT * FROM sync_quarantine')
  // A join has just emptied sync_records: nothing to read.
  const upFront = [...input.records.map((r) => r.name), ...input.deletions, ...quarantineAtStart.map((e) => e.record_name)]
  if (input.mode === 'join') for (const name of upFront) known.set(name, null)
  else await loadKnown(upFront)
  // Stamps of this device's saves whose acknowledgement it has not recorded (8.3 rule 4).
  const inflight = await readInflight(t)
  // Overrides held here without their master while their version names one that is not here (8.2 step 5, #289).
  const detached = (await kvReadJson<Record<string, string>>(t, KV_KEYS.syncDetached)) ?? {}
  const detachedAtStart = JSON.stringify(detached)
  // Overrides whose master was chosen between two that both held here (8.3, a move survives, #408).
  const storedMasters = await kvReadJson<unknown>(t, KV_KEYS.syncOtherMasters)
  const otherMastersAtStart = JSON.stringify(storedMasters ?? {})
  // An entry that is not of its shape is dropped, so a damaged value cannot stop a pull.
  const otherMasters: Record<string, OtherMaster> = Object.fromEntries(
    Object.entries(isPlainObject(storedMasters) ? storedMasters : {}).filter(
      (e): e is [string, OtherMaster] =>
        parseRecordName(e[0])?.table === 'events' && isPlainObject(e[1]) && [e[1].master, e[1].other, e[1].start].every((x) => typeof x === 'string')
    )
  )
  // Rows CloudKit refused, or that wait for such a row (8.1 step 3).
  const keptBack = await readKeptBack(t)
  /**
   * Whether a row here is kept back and iCloud has no version of it: no other device has it. It gives its place to a
   * row that iCloud has (8.5, #422), or that one would be deleted everywhere for a row nobody else gets. A row that
   * could go now, after an edit or an app update, counts too: it is still not in iCloud.
   */
  const onlyHere = async (table: string, id: unknown): Promise<boolean> => {
    const name = recordName(table, String(id))
    // A version of it in this batch, or waiting in quarantine, is one iCloud has.
    return keptBack.has(name) && !toWrite.has(name) && !waiting(name) && (await knownOf(name))?.deleted !== false
  }
  /** The rows that can win a place: not one that is only here, unless there is no other. */
  const contenders = async <T extends { id: string }>(table: string, rows: readonly T[]): Promise<readonly T[]> => {
    const out: T[] = []
    for (const r of rows) if (!(await onlyHere(table, r.id))) out.push(r)
    return out.length > 0 ? out : rows
  }
  // The last op of each row up to dropUpTo. GROUP BY, not a correlated
  // subquery: change_log has no (table_name, row_id) index.
  const pending = new Map<string, 'I' | 'U' | 'D'>()
  for (const r of await t.all<{ table_name: string; row_id: string; op: 'I' | 'U' | 'D' }>(
    `SELECT c.table_name, c.row_id, c.op FROM change_log c
       JOIN (SELECT max(seq) AS seq FROM change_log WHERE seq <= ? GROUP BY table_name, row_id) last ON last.seq = c.seq`,
    [dropUpTo]
  )) {
    pending.set(recordName(r.table_name, r.row_id), r.op)
  }

  const columnsCache = new Map<string, Map<string, ColumnInfo>>()
  const columns = async (table: string) => {
    let c = columnsCache.get(table)
    if (!c) {
      c = await columnsOf(t, table)
      columnsCache.set(table, c)
    }
    return c
  }
  const fkCache = new Map<string, ForeignKey[]>()
  const foreignKeys = async (table: string, d: Driver = t) => {
    let f = fkCache.get(table)
    if (!f) {
      f = await d.all<ForeignKey>(`PRAGMA foreign_key_list(${q(table)})`)
      fkCache.set(table, f)
    }
    return f
  }
  const localRow = (table: string, id: string, d: Driver = t) => d.get<BackupRow>(`SELECT * FROM ${q(table)} WHERE id = ?`, [id])
  const rowExists = async (table: string, id: string, d: Driver = t) => !!(await d.get(`SELECT 1 AS x FROM ${q(table)} WHERE id = ?`, [id]))
  /**
   * Set an override's master on a local row and keep its updated_at (the touch
   * trigger would replace an unchanged one), in a savepoint: false, and nothing
   * changed, when SQLite refuses it.
   */
  const setMaster = async (id: string, value: string | null, updatedAt: unknown, originalStart?: unknown): Promise<boolean> => {
    try {
      await t.tx(async (sp) => {
        await sp.run(`UPDATE events SET recurrence_parent_id = ?, updated_at = '#' WHERE id = ?`, [value, id])
        // A series split moves the occurrence's original start with it (lib/event-series.ts).
        if (typeof originalStart === 'string') await sp.run(`UPDATE events SET original_start = ? WHERE id = ?`, [originalStart, id])
        await sp.run(`UPDATE events SET updated_at = ? WHERE id = ?`, [updatedAt as SqlValue, id])
      })
      return true
    } catch {
      return false
    }
  }

  const quarantineOut = new Map<string, QuarantineEntry>()
  const quarantineDrop = new Set<string>()
  const dropEntries = new Set<string>()
  const lost = new Set<string>()
  const folds: Fold[] = []
  const masterChoices: MasterChoice[] = []
  const toWrite = new Map<string, Write>()
  /** Events rows whose local version is pushed over a version this device cannot apply (8.3, a move survives). */
  const pushLocal: string[] = []
  /** Events versions that lost to a pending local edit (8.3 rule 4): their master can still move the row (#288). */
  const losing: { name: string; id: string; local: BackupRow; row: Record<string, unknown> }[] = []
  // Repeating events that changed here and on another device (8.11).
  const seriesBase = await readSeriesBase(t)
  const seriesChanges = noSeriesChanges()
  /** Received versions that a merge changed: sent, also when the row here had that content already. */
  const mergedHere = new Set<string>()
  /**
   * Merge the deleted days and the end of a series that changed on two devices (8.11 rule 1): the columns of the winner that
   * change with it, or null. A version this device sent itself and edited since is no other person's.
   */
  const mergeOf = (id: string, won: BackupRow, lost: BackupRow): { patch: { recurrence_rule: string; exdates: string } | null; rest: SeriesRest | null } | null => {
    const [w, l] = [seriesVersion(won), seriesVersion(lost)]
    if (!w || !l) return null
    const { rule, exdates, rest } = mergeSeries(seriesBase[id] ?? null, w, l)
    const same = rule === w.rule && exdates.length === w.exdates.length && exdates.every((x) => w.exdates.includes(x))
    return { patch: same ? null : { recurrence_rule: rule, exdates: JSON.stringify(exdates) }, rest }
  }
  /** A series that is deleted on one side, and was changed on the other. */
  const deletedSeries = (id: string, version: SeriesVersion | null, here: boolean) => {
    if (version && seriesBase[id]) seriesChanges.deleted.set(id, { base: seriesBase[id], version, here })
  }
  /** Change columns of an events row and keep its updated_at (the touch trigger would replace an unchanged one). */
  const patchEvent = async (id: string, patch: { recurrence_rule: string; exdates: string }, updatedAt: unknown) => {
    await t.run(`UPDATE events SET recurrence_rule = ?, exdates = ?, updated_at = '#' WHERE id = ?`, [patch.recurrence_rule, patch.exdates, id])
    await t.run('UPDATE events SET updated_at = ? WHERE id = ?', [updatedAt as SqlValue, id])
  }

  /** Change tags of the quarantine entries this batch started with. */
  const quarantinedAtStart = new Map<string, string>()

  const upsertKnown = async (name: string, changeTag: string, systemFields: string, stamp: string) => {
    const p = parseRecordName(name)!
    await t.run(
      `INSERT INTO sync_records (table_name, row_id, change_tag, system_fields, stamp, deleted, deleted_at)
       VALUES (?, ?, ?, ?, ?, 0, NULL)
       ON CONFLICT (table_name, row_id) DO UPDATE SET change_tag = excluded.change_tag,
         system_fields = excluded.system_fields, stamp = excluded.stamp, deleted = 0, deleted_at = NULL`,
      [p.table, p.rowId, changeTag, systemFields, stamp]
    )
    known.set(name, { changeTag, systemFields, stamp, deleted: false })
  }

  const hold = (rec: RemoteRecord, table: string, rowId: string, reason: QuarantineEntry['reason'], detail: string, firstSeenAt: string | null) => {
    const f = rec.fields
    quarantineOut.set(rec.name, {
      name: rec.name,
      table,
      rowId,
      reason,
      detail: detail.slice(0, 200),
      shape: typeof f.shape === 'number' ? f.shape : 0,
      stamp: typeof f.stamp === 'string' ? f.stamp : '',
      changeTag: rec.changeTag,
      systemFields: rec.systemFields,
      data: typeof f.data === 'string' ? f.data : '',
      firstSeenAt,
    })
    quarantineDrop.delete(rec.name)
  }
  const release = (name: string) => {
    quarantineOut.delete(name)
    quarantineDrop.add(name)
  }

  // Log the delete of a row this batch never writes (a losing or orphaned incoming record), so it reaches the cloud.
  const logDelete = async (table: string, id: string) => {
    if (await rowExists(table, id)) await t.run(`DELETE FROM ${q(table)} WHERE id = ?`, [id])
    else await t.run(`INSERT INTO change_log (table_name, row_id, op) VALUES (?, ?, 'D')`, [table, id])
  }

  // --- candidates: the batch's records, then quarantine entries due a recheck --
  const recordNames = new Set(input.records.map((r) => r.name))
  const deletionNames = new Set(input.deletions)
  // Rows this device's Replace could not put in iCloud (8.4, #411). Another device deleted what is under such a row
  // there because it had no parent, or the row itself with a parent the Replace has brought back: those rows stay
  // here, as rows to be sent that iCloud does not have. Not when their parent goes now: then all of it goes.
  const left = await readReplaceLeft(t)
  const leftAtStart = JSON.stringify([...left].sort())
  if (left.size > 0) {
    const rows: { name: string; table: string; row: BackupRow }[] = []
    for (const name of input.deletions) {
      const p = parseRecordName(name)
      const row = p && isSyncTable(p.table) ? await localRow(p.table, p.rowId) : null
      if (p && row) rows.push({ name, table: p.table, row })
    }
    // Parents first: a row stays only with the row it goes with.
    rows.sort((a, b) => tableOrder(a.table) - tableOrder(b.table) || Number(!!a.row.recurrence_parent_id) - Number(!!b.row.recurrence_parent_id))
    for (const { name, table, row } of rows) {
      const parents = (await foreignKeys(table))
        .filter((fk) => fk.on_delete.toUpperCase() === 'CASCADE' && !!row[fk.from])
        .map((fk) => recordName(fk.table, String(row[fk.from])))
      if (parents.some((n) => deletionNames.has(n))) continue
      // A row added here since, under one of them, is covered too. Not one with an unsent change: a person may have
      // moved it there, and iCloud, where it was deleted, still had it elsewhere.
      if (!left.has(name) && (pending.has(name) || !parents.some((n) => left.has(n)))) continue
      deletionNames.delete(name)
      await t.run('DELETE FROM sync_records WHERE table_name = ? AND row_id = ?', [table, row.id as SqlValue])
      known.set(name, null)
      if (!pending.has(name)) await t.run(`INSERT INTO change_log (table_name, row_id, op) VALUES (?, ?, 'U')`, [table, row.id as SqlValue])
    }
  }
  // The deletion is known here, and a person has made the row again since (a split on the same day, 8.11 rule 2): no news.
  for (const name of input.deletions) if (known.get(name)?.deleted === true && pending.has(name) && pending.get(name) !== 'D') deletionNames.delete(name)
  const candidates: Candidate[] = input.records.map((rec) => ({ rec, firstSeenAt: null }))
  for (const e of quarantineAtStart) {
    quarantinedAtStart.set(e.record_name, e.change_tag)
    if (recordNames.has(e.record_name) || deletionNames.has(e.record_name)) continue
    if (input.mode === 'reconcile' && input.zoneNames && !input.zoneNames.has(e.record_name)) {
      // The feed that would have reported the deletion has expired (8.4).
      quarantineDrop.add(e.record_name)
      continue
    }
    if (e.reason !== 'parent_unknown' && !(e.reason === 'invalid' && env.recheckInvalid)) continue
    // No look at its stamp (8.6): applying, saving or deleting any version of a record drops its entry, so
    // an entry with another change tag than sync_records arrived after what is here, next to a tombstone
    // too, whatever the clock of the device that wrote it says (#410). One with the same tag lost to a
    // local edit still to be sent: the conflict rule drops it as this device's own (8.3 rule 1), except for
    // a row whose deletion here only followed from another change (`derived` below), which may come back.
    candidates.push({
      rec: {
        name: e.record_name,
        type: RECORD_TYPES.row,
        changeTag: e.change_tag,
        systemFields: e.system_fields,
        fields: { t: e.table_name, rid: e.row_id, shape: e.shape, stamp: e.stamp, data: e.data },
      },
      firstSeenAt: e.first_seen_at,
    })
  }

  // Whether a newer version of the record waits in quarantine here. A local row whose
  // newer version waits is represented by that version, which may have moved it to
  // another key: it holds no key here, so it is never deleted for a collision on a key
  // it may already have left. A row that wants its key waits instead (step 5).
  const waiting = (name: string): boolean => {
    const tag = quarantineOut.get(name)?.changeTag ?? (quarantineDrop.has(name) ? undefined : quarantinedAtStart.get(name))
    if (tag === undefined) return false
    // By change tag, not by stamp (see the recheck above); a tombstone has none.
    return known.get(name)?.changeTag !== tag
  }
  /**
   * Whether a row is known to be deleted: by this batch, a pending local deletion, or a
   * tombstone (8.4) that no version in this batch or in quarantine has made stale.
   */
  const knownDeleted = async (name: string): Promise<boolean> =>
    deletionNames.has(name) || pending.get(name) === 'D' || ((await knownOf(name))?.deleted === true && !waiting(name) && !recordNames.has(name))
  /** Whether a master (events row) is there after the batch: written by it, or here and not deleted by it. */
  const masterHolds = async (id: string): Promise<boolean> => {
    const name = recordName('events', id)
    return toWrite.has(name) || (!deletionNames.has(name) && pending.get(name) !== 'D' && (await rowExists('events', id)))
  }
  /** Whether a master (events row) was created here and is not in the cloud yet: a pending save, no live sync_records entry. */
  const unsentMaster = async (id: string): Promise<boolean> => {
    const name = recordName('events', id)
    const op = pending.get(name)
    const k = await knownOf(name)
    return (op === 'I' || op === 'U') && (!k || k.deleted)
  }
  const masterRow = async (id: string): Promise<BackupRow | null> => toWrite.get(recordName('events', id))?.row ?? (await localRow('events', id))
  /**
   * Of two versions of an override under two masters that both hold, the master a
   * series split moved it to ("this and following", lib/event-series.ts):
   *   1. the master whose series still generates the version's slot (its original
   *      start). A split that keeps the old series ends it (UNTIL or COUNT) before the
   *      moved slots, so the version that still names it no longer fits there;
   *   2. otherwise the master created last (a split creates the new one), then the
   *      larger id. A split that deletes the old series (one that starts at or before
   *      it) falls under rule 1 of the merge once that deletion is here; the push sends
   *      a split's moves and that deletion as one atomic group (8.1 step 2), so this
   *      tiebreak is left for a deletion that waits behind a held-back row.
   */
  const splitWinner = async (a: { master: string; slot: unknown }, b: { master: string; slot: unknown }): Promise<string> => {
    const generates = async (v: { master: string; slot: unknown }) => {
      const m = await masterRow(v.master)
      if (!m || typeof v.slot !== 'string' || typeof m.start_time !== 'string') return false
      return isSeriesOccurrence({ start_time: m.start_time, recurrence_rule: (m.recurrence_rule as string | null) ?? null }, v.slot)
    }
    const [ga, gb] = [await generates(a), await generates(b)]
    if (ga !== gb) return ga ? a.master : b.master
    const [ca, cb] = [String((await masterRow(a.master))?.created_at ?? ''), String((await masterRow(b.master))?.created_at ?? '')]
    if (ca !== cb) return ca > cb ? a.master : b.master
    return a.master > b.master ? a.master : b.master
  }

  /** The records a version (as stored: its data and shape) references through ON DELETE CASCADE, as this build reads it. */
  const cascadeParentsOf = async (table: string, data: string, shape: number): Promise<string[]> => {
    let row: Record<string, unknown>
    try {
      const parsed: unknown = JSON.parse(data)
      if (!isPlainObject(parsed) || shape > env.codec.shape) return []
      row = upgradeRow(table, parsed, shape, env.codec)
    } catch {
      return []
    }
    return (await foreignKeys(table))
      .filter((fk) => fk.on_delete.toUpperCase() === 'CASCADE' && row[fk.from] !== null && row[fk.from] !== undefined)
      .map((fk) => recordName(fk.table, String(row[fk.from])))
  }
  /**
   * Deletions derived from a deleted parent (8.4, #291, #321): the pending deletion of a
   * record this device holds only in quarantine (no row here and no live sync_records
   * entry: no person here ever had it), whose version there references a row known to be
   * deleted here through ON DELETE CASCADE. It is not a local deletion of the record, so a
   * newer version is decided without it (step 4.1); the deletion stays only while the
   * record still goes with a deleted parent (step 6). An override that a series split
   * elsewhere moved to a master that holds is therefore not deleted after the move.
   */
  const derived = new Set<string>()
  /**
   * The rest of them (#407, #411): deletions of rows this device had, or that arrived after their parent
   * was deleted, and of rows that lost a natural key or a fold, noted when they were logged (kv
   * sync.followedDeletions, written below). Once logged, such an entry looks like one a person made, and
   * only the note tells them apart. A row that lost its key competes for it again: it loses again while the
   * row it lost to is here, and is written when that one is gone (a Replace that has the other).
   */
  const followed = await readFollowedDeletions(t)
  const followedAtStart = JSON.stringify(followed)
  /** Whether nobody edited the row of `rec` after the version with this stamp. */
  const notEditedSince = (rec: RemoteRecord, stamp: string): boolean => {
    const decoded = readRowRecord(rec)
    const at = 'error' in decoded || !isPlainObject(decoded.data) ? null : decoded.data.updated_at
    return typeof at === 'string' && isStamp(stamp) && at <= stampTime(stamp)
  }
  /**
   * Whether the version that arrives is not the one that lost: a person here had moved the row to that key (another
   * day, another name) and iCloud never got the move, so a full fetch brings the row as it was before, under its old
   * key. Nobody changed it since, and the row it lost to is here: it stays deleted. `savedAgain`: also when a Replace
   * saved that version again, with a new tag and stamp, and the updated_at of the version this device had.
   */
  const beforeItsMove = async (rec: RemoteRecord, savedAgain = false): Promise<boolean> => {
    const winner = parseRecordName(followed.folds[rec.name] ?? '')
    const p = parseRecordName(rec.name)
    const had = known.get(rec.name)
    if (!winner || !p || !had || !(had.changeTag === rec.changeTag || (savedAgain && notEditedSince(rec, had.stamp)))) return false
    const name = recordName(winner.table, winner.rowId)
    if (await onlyHere(winner.table, winner.rowId)) return false
    if (deletionNames.has(name) || pending.get(name) === 'D' || !isSyncTable(winner.table) || !(await rowExists(winner.table, winner.rowId))) return false
    return !!(await t.get(`SELECT 1 AS x FROM change_log WHERE table_name = ? AND row_id = ? AND op <> 'D' LIMIT 1`, [p.table, p.rowId]))
  }
  /**
   * Whether a person here gave the old day of a dinner that lost its new one to the dinner `id`, which could take that day
   * only after the other had left it. Only while that is unsent: a device that has both on that day decides by their age,
   * and the two decisions together would delete both. Not while a Replace is waited for either: the deletion of the first
   * one waits then, but the save of `id` goes. The Meta of this batch comes first, since what it says is noted after it.
   */
  const tookItsDay = async (rec: RemoteRecord, id: string): Promise<boolean> =>
    pending.has(recordName('meals', id)) && (input.meta ? input.meta.ready === 1 : !(await waitsForReplace(t))) && (await beforeItsMove(rec, true))
  for (const { rec } of candidates) {
    const run = followed.rows[rec.name]
    if (run === undefined || pending.get(rec.name) !== 'D') continue
    // A person who deleted a winner that is only here (#422) emptied no place: iCloud had given it to this row.
    const winner = parseRecordName(followed.folds[rec.name] ?? '')
    const theirs = decidedByPerson(followed, rec.name, (n) => pending.get(n) === 'D') && !(winner && (await onlyHere(winner.table, winner.rowId)))
    if (theirs || (await beforeItsMove(rec))) continue
    if (run !== '') {
      // It may be a person's own deletion of the row: it followed only if this version goes with a row deleted in the same run.
      const { t: table, data, shape } = rec.fields
      if (typeof table !== 'string' || typeof data !== 'string' || typeof shape !== 'number') continue
      const parents = new Set(followed.runs[run] ?? [])
      if (!(await cascadeParentsOf(table, data, shape)).some((p) => parents.has(p))) continue
    }
    derived.add(rec.name)
  }
  for (const e of quarantineAtStart) {
    if (pending.get(e.record_name) !== 'D' || !isSyncTable(e.table_name)) continue
    const k = known.get(e.record_name)
    if ((k && !k.deleted) || (await rowExists(e.table_name, e.row_id))) continue
    for (const p of await cascadeParentsOf(e.table_name, e.data, e.shape)) {
      if (await knownDeleted(p)) {
        derived.add(e.record_name)
        break
      }
    }
  }
  /** Overrides held in quarantine by the orphan rule until their deletion is sent, and their member rows (step 4.3, #321). */
  const heldOrphans = new Set<string>()

  // --- steps 3 and 4.1: decode, the conflict rule, validation -------------------
  for (const c of candidates) {
    const rec = c.rec
    const decoded = readRowRecord(rec)
    if ('error' in decoded) {
      hold(rec, decoded.table, decoded.rowId, 'invalid', decoded.error, c.firstSeenAt)
      continue
    }
    const { table, rowId, shape, stamp } = decoded
    if (input.forceQuarantine?.has(rec.name)) {
      hold(rec, table, rowId, 'invalid', 'it left a broken reference', c.firstSeenAt)
      continue
    }
    if (!isSyncTable(table)) {
      hold(rec, table, rowId, 'invalid', 'its table is not shared by this version', c.firstSeenAt)
      continue
    }
    if (!isStamp(stamp)) {
      hold(rec, table, rowId, 'invalid', 'it has no valid version stamp', c.firstSeenAt)
      continue
    }
    if (shape > env.codec.shape) {
      // Only an entry kept from a newer build reaches here (the gate pauses on a pulled one).
      hold(rec, table, rowId, 'invalid', 'it was written by a newer version', c.firstSeenAt)
      continue
    }
    // The version this device had does not count for a row that went with its parent: a full fetch can bring that same one.
    const k = rec.name in followed.rows && derived.has(rec.name) ? null : known.get(rec.name)
    const local = await localRow(table, rowId)
    const decision = decide({
      remote: { changeTag: rec.changeTag, stamp },
      known: k ? { changeTag: k.changeTag, stamp: k.stamp, deleted: k.deleted } : null,
      localUpdatedAt: local?.updated_at,
      localExists: !!local,
      localMatches: !!local && isPlainObject(decoded.data) && sameColumns(local, atCodecShape(table, decoded.data, shape, env.codec)),
      pendingOp: derived.has(rec.name) ? null : (pending.get(rec.name) ?? null),
      deviceId: env.deviceId,
      ownSend: inflight[rec.name]?.includes(stamp) ?? false,
    })
    if (decision === 'own' || decision === 'local_delete') {
      if (decision === 'local_delete' && table === 'events' && isPlainObject(decoded.data)) deletedSeries(rowId, seriesVersion(decoded.data), false)
      release(rec.name)
      continue
    }
    if (decision === 'ack_lost') {
      // This device's own save, acknowledged now: the row is already right.
      await upsertKnown(rec.name, rec.changeTag, rec.systemFields, stamp)
      dropEntries.add(rec.name)
      release(rec.name)
      continue
    }

    let row: BackupRow | null = null
    let invalid: string | null = null
    try {
      if (!isPlainObject(decoded.data)) throw new BackupError('not an object', `a ${table} row is not an object`)
      const upgraded = upgradeRow(table, decoded.data, shape, env.codec)
      row = validateRow(table, await columns(table), upgraded, { sync: { rowId } })
      invalid = env.extraValidate?.(table, row) ?? null
      if (!invalid && table === 'households' && input.mode === 'join' && rowId !== input.joinHouseholdId) {
        invalid = 'it is another household than the one shared'
      }
    } catch (err) {
      invalid = err instanceof BackupError ? (err.detail ?? err.message) : err instanceof Error ? err.message : String(err)
    }

    if (invalid !== null || row === null) {
      // Rules 2 to 4 still decide on R's stamp (8.3): a winning R drops the local
      // edit and is applied by the recheck; a losing R is overwritten by the push.
      hold(rec, table, rowId, 'invalid', invalid ?? 'invalid', c.firstSeenAt)
      const remoteRemoval = table === 'members' ? removalOf(decoded.data) : null
      let effective = decision
      if (effective === 'remote_wins' && table === 'members' && local && typeof local.deleted_at === 'string' && remoteRemoval === null) {
        // Sticky removal (8.4): R cannot be merged here, and dropping the local
        // removal would let the recheck bring the member back. The removal is
        // kept and pushed over R instead.
        effective = 'local_wins'
      }
      if ((effective === 'remote_wins' || effective === 'accept') && table === 'events' && local && isPlainObject(decoded.data)) {
        // A move survives (8.4, #288) the same way: R names a master known to be deleted
        // here (or, concurrent with a local edit, an older master than the split that
        // moved the local row), the local row another master that holds. R cannot be
        // merged here, so the local version is kept and pushed over R.
        const theirs = decoded.data.recurrence_parent_id
        const ours = local.recurrence_parent_id
        if (typeof theirs === 'string' && ours !== null && ours !== undefined && String(ours) !== theirs && (await masterHolds(String(ours)))) {
          const gone = await knownDeleted(recordName('events', theirs))
          const split =
            effective === 'remote_wins' &&
            (await masterHolds(theirs)) &&
            (await splitWinner({ master: String(ours), slot: local.original_start }, { master: theirs, slot: decoded.data.original_start })) === String(ours)
          if (gone || split) {
            // Pushed over R even without a pending edit here: logged once the bookkeeping is done.
            if (!pending.has(rec.name)) pushLocal.push(rowId)
            effective = 'local_wins'
          }
        }
      }
      if (effective === 'remote_wins') dropEntries.add(rec.name)
      if (effective === 'local_wins') {
        if (table === 'events' && local && isPlainObject(decoded.data)) {
          try {
            losing.push({ name: rec.name, id: rowId, local, row: upgradeRow(table, decoded.data, shape, env.codec) })
          } catch {
            // A version this build cannot read names no master it could take.
          }
        }
        await upsertKnown(rec.name, rec.changeTag, rec.systemFields, stamp)
        if (table === 'members' && local && local.deleted_at === null && remoteRemoval !== null) {
          // Sticky removal (8.4): the local version wins and R was removed.
          await t.run('UPDATE members SET deleted_at = ? WHERE id = ?', [remoteRemoval, rowId])
        }
      }
      continue
    }

    if (decision === 'local_wins') {
      // Keep the local edit; the next push overwrites R without another conflict.
      if (table === 'events' && local) losing.push({ name: rec.name, id: rowId, local, row })
      await upsertKnown(rec.name, rec.changeTag, rec.systemFields, stamp)
      release(rec.name)
      if (table === 'members' && local && local.deleted_at === null && typeof row.deleted_at === 'string') {
        // Sticky removal (8.4): the local version wins and R was removed.
        await t.run('UPDATE members SET deleted_at = ? WHERE id = ?', [row.deleted_at, rowId])
      }
      if (table === 'events' && local) {
        seriesChanges.received.set(rowId, seriesVersion(row))
        const ownSend = (inflight[rec.name]?.includes(stamp) ?? false) && stampDevice(stamp) === env.deviceId
        const merge = ownSend ? null : mergeOf(rowId, local, row)
        if (merge) {
          seriesChanges.before.set(rowId, seriesVersion(local)!)
          if (merge.rest) seriesChanges.merged.set(rowId, { rest: merge.rest, wonHere: true })
          if (merge.patch) await patchEvent(rowId, merge.patch, local.updated_at)
        }
      }
      continue
    }

    const received: BackupRow = { ...row }
    if (decision === 'remote_wins') {
      dropEntries.add(rec.name)
      if (table === 'members' && local && typeof local.deleted_at === 'string' && row.deleted_at === null) {
        // Sticky removal (8.4): R wins and the local version was removed. The
        // merged row gets a new stamp and is pushed.
        row.deleted_at = local.deleted_at
        row.updated_at = maxIso(nowIso, addMs(stampTime(stamp), 1))
      }
      if (table === 'events' && local) {
        const merge = mergeOf(rowId, row, local)
        if (merge?.patch) {
          Object.assign(row, merge.patch)
          mergedHere.add(rowId)
        }
        if (merge?.rest) seriesChanges.merged.set(rowId, { rest: merge.rest, wonHere: false })
      }
    }
    toWrite.set(rec.name, { name: rec.name, table, id: rowId, row, received, before: local, rec, stamp, decision, firstSeenAt: c.firstSeenAt })
  }

  // --- step 4.2: natural keys, after this batch's deletions --------------------
  const loseIncoming = async (w: Write) => {
    toWrite.delete(w.name)
    lost.add(w.name)
    release(w.name)
    await logDelete(w.table, w.id)
  }
  const loseLocal = async (table: string, id: string) => {
    lost.add(recordName(table, id))
    await t.run(`DELETE FROM ${q(table)} WHERE id = ?`, [id])
  }

  // --- step 5 (first part): deletions, children first ---------------------------
  // Decided above (4.1) and written before the natural-key lookup (4.2), so the
  // lookup sees the local rows as they are after them.
  const deletedAsReceived: string[] = []
  const deletions = [...deletionNames]
    .map((name) => ({ name, p: parseRecordName(name) }))
    .filter((x): x is { name: string; p: { table: string; rowId: string } } => !!x.p && isSyncTable(x.p.table) && x.p.table !== 'households')
    .sort((a, b) => tableOrder(b.p.table) - tableOrder(a.p.table))

  // A move goes before a deletion's cascade (8.2 step 5, #286). An override
  // whose version in this batch, a newer version waiting in quarantine, or a
  // version that lost to a pending local edit here (#288), names another master
  // than the local row does, while this batch deletes the local row's master (a
  // series split moved it to a new master), takes that version's master first:
  // the new master when it is here or the batch writes it, none otherwise (kept
  // in sync.detached, #289). The cascade then spares the override and its member
  // rows. This is the only CASCADE reference that moves (a meal's event, an
  // event's member rows and a list's items never do), so no other reference is
  // touched. `moved` keeps the overrides moved, so one whose version is not
  // written keeps a master that holds; the adjustment itself is not pushed, but a
  // pending local edit of the row is, with its new master.
  const moved = new Set<string>()
  {
    const deleting = new Set(deletions.map((d) => d.name))
    type Version = { name: string; id: string; local: BackupRow; row: Record<string, unknown>; w?: Write; lost?: boolean }
    const versions: Version[] = losing.map((v) => ({ ...v, lost: true }))
    for (const w of toWrite.values()) if (w.table === 'events' && w.before) versions.push({ name: w.name, id: w.id, local: w.before, row: w.row, w })
    if (deletions.some((d) => d.p.table === 'events')) {
      const held = new Map<string, { data: string; shape: number }>()
      for (const e of quarantineAtStart) held.set(e.record_name, { data: e.data, shape: e.shape })
      for (const e of quarantineOut.values()) held.set(e.name, { data: e.data, shape: e.shape })
      for (const [name, h] of held) {
        const p = parseRecordName(name)
        if (p?.table !== 'events' || toWrite.has(name) || deleting.has(name) || !waiting(name)) continue
        // As this build reads it: the row upgrades of its shape first (8.7).
        let row: Record<string, unknown>
        try {
          const data: unknown = JSON.parse(h.data)
          if (!isPlainObject(data) || h.shape > env.codec.shape) continue
          row = upgradeRow('events', data, h.shape, env.codec)
        } catch {
          continue
        }
        const local = await localRow('events', p.rowId)
        if (local) versions.push({ name, id: p.rowId, local, row })
      }
    }
    for (const v of versions) {
      if (!Object.hasOwn(v.row, 'recurrence_parent_id')) continue
      // A row held without its master (sync.detached) has that master as its own.
      const own = v.local.recurrence_parent_id === null || v.local.recurrence_parent_id === undefined ? null : String(v.local.recurrence_parent_id)
      const was = own ?? detached[v.name] ?? null
      const next = v.row.recurrence_parent_id
      if (was === null || (next !== null && typeof next !== 'string') || next === was) continue
      if (deleting.has(recordName('events', was))) {
        const here = next !== null && (await masterHolds(next))
        if (own === null) {
          // Already without a master here: only the master its version names changes.
          if (here && (await setMaster(v.id, next, v.local.updated_at, v.row.original_start))) moved.add(v.name)
          else if (next !== null) {
            // With the original start under it, or an edit here would push that master with the slot of the deleted one.
            if (await setMaster(v.id, null, v.local.updated_at, v.row.original_start)) moved.add(v.name)
            detached[v.name] = next
          } else delete detached[v.name]
          continue
        }
        if (await setMaster(v.id, here ? next : null, v.local.updated_at, v.row.original_start)) {
          moved.add(v.name)
          if (!here && next !== null) detached[v.name] = next
        }
        continue
      }
      // A version that lost to a pending local edit here, under another master, when one of the two
      // masters is not here (#347): the one R names waits in quarantine (a stricter build) or is not
      // here yet, or the local row is held without its master (sync.detached). This device cannot
      // compare them (8.3, a move survives), and it never had the move R may carry: pushed as it is,
      // its stale master would overwrite a split's move on every device. So the local edit takes R's
      // master and original start, held without a master while that master is not here (#289), and
      // the push sends it. A row under a master created here that is not in the cloud yet is itself a
      // split's move made here, concurrent with R's: it keeps its master, and is pushed over R.
      if (v.lost && next !== null && !(await knownDeleted(recordName('events', next)))) {
        const nextHere = await masterHolds(next)
        if (own !== null && !nextHere && (await unsentMaster(own))) masterChoices.push({ name: v.name, master: own, outcome: 'kept' })
        else if (own === null || !nextHere) {
          if (nextHere) {
            if (await setMaster(v.id, next, v.local.updated_at, v.row.original_start)) {
              moved.add(v.name)
              delete detached[v.name]
              masterChoices.push({ name: v.name, master: next, outcome: 'taken' })
            }
          } else if (await setMaster(v.id, null, v.local.updated_at, v.row.original_start)) {
            moved.add(v.name)
            detached[v.name] = next
            masterChoices.push({ name: v.name, master: next, outcome: 'held' })
          }
          continue
        }
      }
      // Two concurrent versions under two masters that both hold (8.3 rule 4): the move
      // wins, whichever version wins on stamps. The merged row is pushed.
      if (own === null || next === null || !(v.lost || v.w?.decision === 'remote_wins')) continue
      if (!(await masterHolds(own)) || !(await masterHolds(next))) continue
      const winner = await splitWinner({ master: own, slot: v.local.original_start }, { master: next, slot: v.row.original_start })
      const [other, start] = winner === own ? [next, v.row.original_start] : [own, v.local.original_start]
      if (typeof start === 'string') otherMasters[v.name] = { master: winner, other, start }
      if (v.lost && winner === next) {
        // The local edit wins on every other column, and its push carries the move.
        if (await setMaster(v.id, next, v.local.updated_at, v.row.original_start)) moved.add(v.name)
      } else if (v.w && winner === own) {
        v.w.row.recurrence_parent_id = own
        v.w.row.original_start = v.local.original_start
        v.w.row.updated_at = maxIso(nowIso, addMs(stampTime(v.w.stamp), 1))
      }
    }
    // The master chosen between two in an earlier batch is deleted now, by a deletion that came without the
    // override's (#408): on the device that deleted it the override was not under it, so the choice was wrong (a
    // split's deletion of the old series that came late, with clocks that disagree about which series is newer).
    // The override takes the other master instead of going with this one, and that is pushed: the cloud's version
    // may name the deleted one.
    for (const [name, choice] of Object.entries(otherMasters)) {
      if (!deleting.has(recordName('events', choice.master)) || moved.has(name)) continue
      const id = parseRecordName(name)!.rowId
      const row = await localRow('events', id)
      if (!row || row.recurrence_parent_id !== choice.master || !(await masterHolds(choice.other))) continue
      if (!(await setMaster(id, choice.other, row.updated_at, choice.start))) continue
      moved.add(name)
      const w = toWrite.get(name)
      // A version this batch writes keeps that master if it names the deleted one (step 4.3).
      if (w) w.before = await localRow('events', id)
      else if (!pending.has(name)) pushLocal.push(id)
    }
  }

  for (const { name, p } of deletions) {
    if (p.table === 'events' && pending.has(name)) deletedSeries(p.rowId, seriesVersion(await localRow('events', p.rowId)), true)
    await t.run(`DELETE FROM ${q(p.table)} WHERE id = ?`, [p.rowId])
    await t.run(
      `INSERT INTO sync_records (table_name, row_id, change_tag, system_fields, stamp, deleted, deleted_at)
       VALUES (?, ?, NULL, NULL, ?, 1, ?)
       ON CONFLICT (table_name, row_id) DO UPDATE SET change_tag = NULL, system_fields = NULL, deleted = 1, deleted_at = excluded.deleted_at`,
      [p.table, p.rowId, makeStamp(nowIso, env.deviceId), nowIso]
    )
    const k = known.get(name)
    known.set(name, { changeTag: null, systemFields: null, stamp: k?.stamp ?? makeStamp(nowIso, env.deviceId), deleted: true })
    release(name)
    deletedAsReceived.push(name)
  }
  // A person here deleted the parent too, and its children's deletions, which the same delete logged
  // right before it, are still to go. The parent's own goes now (it is deleted in the cloud already), so
  // a Replace that brings the parent back brings the children back too (#407). The log cannot tell a child
  // the person had removed just before the parent: that one is noted as well, and comes back with it.
  const superseded = new Set(deletedAsReceived.filter((name) => pending.get(name) === 'D'))
  if (superseded.size > 0) {
    const cascades = async (table: string) => (await foreignKeys(table)).filter((fk) => fk.on_delete.toUpperCase() === 'CASCADE').map((fk) => fk.table)
    const log = await t.all<{ table_name: string; row_id: string; op: string }>('SELECT table_name, row_id, op FROM change_log WHERE seq <= ? ORDER BY seq', [startSeq])
    for (let i = log.length - 1; i >= 0; i--) {
      if (log[i].op !== 'D') continue
      // Back through the run of deletions this one ends. A row can have followed only from one deleted after it, of a
      // table it references: those that may have followed from a parent whose deletion was received, or from another
      // such row, are noted. They may as well have followed from any other parent deleted after them, whose own
      // deletion is still to go, so the run has every row of it that they can have gone with.
      let run: string | null = null
      const deleted: string[] = []
      const tables = new Set<string>()
      /** The tables of the received parents and of the rows noted. */
      const from = new Set<string>()
      /** The tables the rows noted can go with. */
      const possible = new Set<string>()
      let j = i
      for (; j >= 0; j--) {
        const e = log[j]
        if (e.op === 'D') {
          const name = recordName(e.table_name, e.row_id)
          // One noted before keeps its note, which knew every parent deleted with it.
          const parents = await cascades(e.table_name)
          if (followed.rows[name] === undefined && parents.some((table) => from.has(table))) {
            followed.rows[name] = run!
            from.add(e.table_name)
            for (const table of parents) possible.add(table)
          }
          if (superseded.has(name)) {
            run ??= name
            from.add(e.table_name)
          }
          deleted.push(name)
          tables.add(e.table_name)
          continue
        }
        // The same delete also logs an edit of each row whose reference it cleared (a chore's completions).
        if (e.op !== 'U' || !(await foreignKeys(e.table_name)).some((fk) => tables.has(fk.table) && fk.on_delete.toUpperCase() === 'SET NULL')) break
      }
      if (run !== null) followed.runs[run] = [...new Set([...(followed.runs[run] ?? []), ...deleted.filter((n) => possible.has(parseRecordName(n)!.table))])]
      // The whole run is done: no parent within it is walked from again.
      i = j + 1
    }
  }
  // A person here had deleted the row that another lost its key to, or a parent of it: that decided the other's deletion
  // too, and only the person's pending entries, which go now, said so (#411, #413).
  await settleDecidedByPerson(
    followed,
    (winner) => superseded.has(winner),
    () => t.all<LogEntry>('SELECT table_name, row_id, op FROM change_log WHERE seq <= ? ORDER BY seq', [startSeq]),
    async (table, on) => (await foreignKeys(table)).filter((fk) => fk.on_delete.toUpperCase() === (on === 'cascade' ? 'CASCADE' : 'SET NULL')).map((fk) => fk.table)
  )
  // Delete wins over a pending local edit (8.4).
  await deleteLogEntries(
    t,
    deletions.map(({ p }) => ({ table: p.table, id: p.rowId })),
    { upTo: startSeq }
  )

  for (const nk of NATURAL_KEYS) {
    const tableWrites = [...toWrite.values()].filter((x) => x.table === nk.table)
    if (tableWrites.length === 0) continue
    if (nk.rule === 'pantry_fold') {
      // The row it lost to took its amount and iCloud does not have that yet (it goes with or after this deletion, 8.1
      // step 2): it loses again, whatever its key, without a second merge (#411). A version of that row in this batch
      // does not have the amount: then the two are merged as any others.
      /** By winner that is only here: the rows it merged, which are back. */
      const back = new Map<string, Write[]>()
      for (const w of tableWrites) {
        const winner = derived.has(w.name) ? parseRecordName(followed.folds[w.name] ?? '') : null
        if (!winner) continue
        const name = recordName(winner.table, winner.rowId)
        if (await onlyHere(winner.table, winner.rowId)) {
          back.set(winner.rowId, [...(back.get(winner.rowId) ?? []), w])
          continue
        }
        if (toWrite.has(name) || !pending.has(name) || !(await rowExists(winner.table, winner.rowId))) continue
        folds.push({ table: nk.table, loser: w.id, winner: winner.rowId })
        await loseIncoming(w)
      }
      // CloudKit refused the row that won (#422): the oldest of those it merged takes its place, and its amount, which has
      // theirs in it already. Not when that one was edited since: then its own amount is the latest that a person gave.
      for (const [id, merged] of back) {
        const refused = await localRow(nk.table, id)
        if (!refused) continue
        const stays = [...merged].sort((a, b) => byAge(a.row, b.row))[0]
        for (const w of merged) {
          if (w === stays) continue
          folds.push({ table: nk.table, loser: w.id, winner: stays.id })
          await loseIncoming(w)
        }
        folds.push({ table: nk.table, loser: id, winner: stays.id })
        await loseLocal(nk.table, id)
        const { fields } = foldDuplicates([stays.row, refused], pantryFields)
        const latest = String(stays.row.updated_at) > String(refused.updated_at) ? stays.row : refused
        Object.assign(stays.row, {
          quantity: latest.quantity,
          unit: latest.unit,
          category: fields.category,
          expires_on: fields.expires_on,
          is_staple: fields.is_staple ? 1 : 0,
          updated_at: latest.updated_at,
        })
      }
    }
    // A local row with an incoming version is represented by that version (which may move it to another key).
    const incomingIds = new Set(tableWrites.map((x) => x.id))
    const byKey = new Map<string, Write[]>()
    for (const w of tableWrites) {
      const key = nk.columns.map((c) => w.row[c])
      if (key.some((v) => v === null || v === undefined)) continue
      const keyText = JSON.stringify(key)
      const list = byKey.get(keyText)
      if (list) list.push(w)
      else byKey.set(keyText, [w])
    }
    for (const [keyText, group] of byKey) {
      const incoming = group.filter((x) => toWrite.has(x.name))
      let locals = (
        await t.all<BackupRow>(
          `SELECT * FROM ${q(nk.table)} WHERE ${nk.columns.map((c) => `${q(c)} = ?`).join(' AND ')}`,
          JSON.parse(keyText) as SqlValue[]
        )
      ).filter((r) => !incomingIds.has(String(r.id)) && !waiting(recordName(nk.table, String(r.id))))
      if (incoming.length + locals.length < 2) continue
      if (input.mode === 'reconcile' && incoming.length > 0 && nk.rule !== 'pantry_fold') {
        // The whole zone, without its deletions (8.4): a local row it lacks whose save this
        // device sent without recording the acknowledgement (sync.inflight, no sync_records
        // entry) may have been saved and then deleted elsewhere, its key taken by the
        // incoming row. It holds no key against a record of the zone: it loses. Pantry
        // items fold as always: the merge keeps what the row held.
        const unconfirmed: BackupRow[] = []
        for (const r of locals) {
          const name = recordName(nk.table, String(r.id))
          if (inflight[name] && !(await knownOf(name))) unconfirmed.push(r)
        }
        for (const r of unconfirmed) {
          folds.push({ table: nk.table, loser: String(r.id), winner: incoming[0].id })
          await loseLocal(nk.table, String(r.id))
        }
        locals = locals.filter((r) => !unconfirmed.includes(r))
        if (incoming.length + locals.length < 2) continue
      }

      if (nk.rule === 'pantry_fold') {
        type Holder = { id: string; created_at: unknown; updated_at: unknown; row: BackupRow; w: Write | null }
        const holders: Holder[] = [
          ...incoming.map((x) => ({ id: x.id, created_at: x.row.created_at, updated_at: x.row.updated_at, row: x.row, w: x })),
          ...locals.map((r) => ({ id: String(r.id), created_at: r.created_at, updated_at: r.updated_at, row: r, w: null })),
        ]
        const fieldsOf = (h: Holder): PantryFields => pantryFields(h.row)
        const { fields } = foldDuplicates(holders, fieldsOf)
        const { survivor } = foldDuplicates(await contenders(nk.table, holders), fieldsOf)
        for (const l of holders) {
          if (l === survivor) continue
          folds.push({ table: nk.table, loser: l.id, winner: survivor.id })
          if (l.w) await loseIncoming(l.w)
          else await loseLocal(nk.table, l.id)
        }
        const updatedAt = holders.map((h) => String(h.updated_at ?? '')).reduce((a, b) => (b > a ? b : a), '')
        const merged = {
          quantity: fields.quantity,
          unit: fields.unit,
          category: fields.category,
          expires_on: fields.expires_on,
          is_staple: fields.is_staple ? 1 : 0,
          updated_at: updatedAt,
        }
        if (survivor.w) Object.assign(survivor.w.row, merged)
        // Written exactly, so two devices folding the same rows write the same row (ambiguity 13).
        else await putRow(t, 'pantry_items', { ...survivor.row, ...merged })
        continue
      }

      const holders = [
        ...incoming.map((x) => ({ id: x.id, createdAt: String(x.row.created_at ?? ''), w: x as Write | null })),
        ...locals.map((r) => ({ id: String(r.id), createdAt: String(r.created_at ?? ''), w: null as Write | null })),
      ]
      const taker = nk.table === 'meals' && locals.length === 1 && incoming.length === 1 && (await tookItsDay(incoming[0].rec, String(locals[0].id)))
      const winner = taker ? holders[1] : keyWinner(nk.rule, await contenders(nk.table, holders))
      for (const h of holders) {
        if (h === winner) continue
        folds.push({ table: nk.table, loser: h.id, winner: winner.id })
        if (h.w) await loseIncoming(h.w)
        else await loseLocal(nk.table, h.id)
      }
    }
  }

  // --- step 4.3: references, until nothing changes -----------------------------
  const unknownParents = new Set<string>(quarantineOut.keys())
  // A full fetch (join, reconcile) sees every record in the zone. The push never puts a
  // child in the cloud before its parent (8.1 step 3), so a parent missing from it was
  // deleted, even when the deletion never reached this device (8.4, #291).
  const inZone: ReadonlySet<string> | null =
    input.mode === 'join' ? new Set(input.records.map((r) => r.name)) : input.mode === 'reconcile' ? (input.zoneNames ?? null) : null
  const byOrder = () =>
    [...toWrite.values()].sort(
      (a, b) =>
        tableOrder(a.table) - tableOrder(b.table) ||
        (a.table === 'events' ? Number(a.row.recurrence_parent_id !== null) - Number(b.row.recurrence_parent_id !== null) : 0) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    )
  for (let changed = true; changed; ) {
    changed = false
    for (const w of byOrder()) {
      if (!toWrite.has(w.name)) continue
      for (const fk of await foreignKeys(w.table)) {
        const v = w.row[fk.from]
        if (v === null || v === undefined) continue
        const parent = recordName(fk.table, String(v))
        if (toWrite.has(parent)) continue
        // A parent row this device has satisfies the reference, even when a
        // newer version of it is held in quarantine.
        if (await rowExists(fk.table, String(v))) continue
        // Known deleted: a tombstone, this batch deleted it or lost it its key,
        // or this device deleted it and has not pushed the deletion yet. A
        // tombstone whose row has a newer version waiting in quarantine is not:
        // the row was created again (a Replace brings back a row it has), and
        // this device cannot apply that version yet. The child waits for it.
        const tombstone = (await knownOf(parent))?.deleted === true && !waiting(parent)
        const absent = inZone !== null && isSyncTable(fk.table) && !inZone.has(parent)
        const gone = !unknownParents.has(parent) && (lost.has(parent) || tombstone || absent || pending.get(parent) === 'D')
        if (
          input.mode !== 'join' &&
          !w.before &&
          fk.on_delete.toUpperCase() === 'CASCADE' &&
          (heldOrphans.has(parent) || (gone && ((w.table === 'events' && fk.from === 'recurrence_parent_id') || derived.has(parent)))) &&
          (await knownOf(w.name))?.deleted !== false
        ) {
          // The orphan rule for an override this device does not have (no row here and no live
          // sync_records entry), under a master known to be deleted, and for the member rows of
          // such an override (8.4, #321): not written, and
          // its deletion is logged (once), but its version is kept in quarantine until that
          // deletion is sent. A series split elsewhere can still move it to a master that holds
          // before then (the deletion can wait behind a refused one); the version that moves it
          // is then written, and the deletion dropped (step 6), with the member rows kept here.
          // The same for a child of a record whose deletion here is derived (an override held
          // here by a stricter build, its master deleted here, #291): its deletion is derived too,
          // and goes, or is dropped, with its parent's.
          toWrite.delete(w.name)
          hold(w.rec, w.table, w.id, 'parent_unknown', `going with its deleted ${fk.table.replace(/_/g, ' ')} row`, w.firstSeenAt)
          unknownParents.add(w.name)
          heldOrphans.add(w.name)
          if (pending.get(w.name) !== 'D') await t.run(`INSERT INTO change_log (table_name, row_id, op) VALUES (?, ?, 'D')`, [w.table, w.id])
          changed = true
          break
        }
        if (gone) {
          // A move survives (8.4, #288): an override whose version names a master known to be
          // deleted, while this device's row of it is under another master that holds (a series
          // split moved it here, and the version was edited without that move), keeps this
          // device's master. The merged row gets a new stamp and is pushed.
          const keep = w.table === 'events' && fk.from === 'recurrence_parent_id' ? w.before?.recurrence_parent_id : null
          if (keep !== null && keep !== undefined && String(keep) !== String(v)) {
            const keepName = recordName('events', String(keep))
            if (!unknownParents.has(keepName) && (toWrite.has(keepName) || (await rowExists('events', String(keep))))) {
              w.row.recurrence_parent_id = keep
              w.row.original_start = w.before!.original_start
              w.row.updated_at = maxIso(nowIso, addMs(stampTime(w.stamp), 1))
              changed = true
              break
            }
          }
          // The orphan rule (8.4): the parent's delete wins.
          if (fk.on_delete.toUpperCase() === 'CASCADE') {
            await loseIncoming(w)
            changed = true
            break
          }
          w.row[fk.from] = null
          continue
        }
        // Unknown parent: wait in quarantine for it or its deletion.
        toWrite.delete(w.name)
        hold(w.rec, w.table, w.id, 'parent_unknown', `waiting for its ${fk.table.replace(/_/g, ' ')} row`, w.firstSeenAt)
        unknownParents.add(w.name)
        changed = true
        break
      }
    }
  }

  // --- step 5: upserts in foreign-key order, one savepoint each ----------------
  // Table by table. A UNIQUE failure means "not yet": another row of this batch
  // may still be moving off that natural key (8.5). Such a row is tried again
  // after the rest of its table, until nothing changes. Then the local rows in
  // the way that this batch moves too are parked off their keys (a swap or a
  // longer cycle) and the rest is tried again. If a parked row's own write
  // still fails, the table's writes are undone and run again with that row
  // left where it is. A row that still collides waits in quarantine as
  // 'parent_unknown' (checked again on every pull) for the row in its way to
  // move or go; it is never refused as invalid.
  type Outcome = { kind: 'written' } | { kind: 'held'; reason: QuarantineEntry['reason']; detail: string }
  const tryPut = async (d: Driver, w: Write): Promise<string | null> => {
    try {
      await d.tx((sp) => putRow(sp, w.table, w.row))
      return null
    } catch (err) {
      return err instanceof Error ? err.message.split('\n')[0] : String(err)
    }
  }
  const writeTable = async (group: readonly Write[], nk: NaturalKey | null, pinned: ReadonlySet<string>) => {
    const outcomes = new Map<string, Outcome>()
    try {
      await t.tx(async (s) => {
        // Held in this attempt: a parent for the rows after it in the same table (an events series master).
        const failed = new Set<string>()
        const parked = new Set<string>()
        let waitingRows: Write[] = [...group]
        const keyText = (row: BackupRow) => (nk ? JSON.stringify(nk.columns.map((c) => row[c] ?? null)) : '')
        // One pass over the waiting rows. A row that fails on its key waits on that
        // key, and a write that moves a row off its old key tries the rows waiting
        // on that key again at once: a chain of moves (every dinner one day later)
        // is written in one pass, not one row per pass.
        const pass = async (): Promise<boolean> => {
          let progress = false
          const settled = new Set<Write>()
          const onKey = new Map<string, Write[]>()
          /** Try `w`; returns the key its write gave up, if any. */
          const attempt = async (w: Write): Promise<string | null> => {
            let blocked: string | null = null
            for (const fk of await foreignKeys(w.table, s)) {
              const v = w.row[fk.from]
              if (v === null || v === undefined) continue
              const parent = recordName(fk.table, String(v))
              if (!unknownParents.has(parent) && !failed.has(parent)) continue
              // A parent whose write failed just now: the child waits, unless an older version of the parent is here.
              if (!(await rowExists(fk.table, String(v), s))) blocked = fk.table
            }
            if (blocked) {
              outcomes.set(w.name, { kind: 'held', reason: 'parent_unknown', detail: `waiting for its ${blocked.replace(/_/g, ' ')} row` })
              failed.add(w.name)
              settled.add(w)
              progress = true
              return null
            }
            const err = await tryPut(s, w)
            if (err === null) {
              outcomes.set(w.name, { kind: 'written' })
              settled.add(w)
              progress = true
              const freed = nk && w.before ? keyText(w.before) : null
              return freed !== null && freed !== keyText(w.row) ? freed : null
            }
            if (/UNIQUE constraint failed/.test(err) && w.table === 'media') {
              // Not a natural key that moves: file names come from a fresh id and never change (8.5), so a
              // collision means a damaged or hostile record. Neither row is deleted; the incoming one waits.
              outcomes.set(w.name, { kind: 'held', reason: 'invalid', detail: MEDIA_NAME_TAKEN_DETAIL })
              failed.add(w.name)
              settled.add(w)
              progress = true
            } else if (/UNIQUE constraint failed/.test(err)) {
              const k = keyText(w.row)
              const list = onKey.get(k)
              if (list) list.push(w)
              else onKey.set(k, [w])
            } else {
              outcomes.set(w.name, { kind: 'held', reason: 'invalid', detail: `this device's database refused it (${err.slice(0, 120)})` })
              failed.add(w.name)
              settled.add(w)
              progress = true
            }
            return null
          }
          for (const first of waitingRows) {
            const queue = [first]
            while (queue.length > 0) {
              const freed = await attempt(queue.pop()!)
              const next = freed === null ? undefined : onKey.get(freed)
              if (next) {
                onKey.delete(freed!)
                queue.push(...next)
              }
            }
          }
          waitingRows = waitingRows.filter((w) => !settled.has(w))
          return progress
        }
        while (waitingRows.length > 0 && (await pass())) {
          // until nothing changes
        }
        if (waitingRows.length > 0 && nk) {
          for (const w of waitingRows) {
            if (pinned.has(w.name)) continue
            const cur = await localRow(w.table, w.id, s)
            // Only a row that moves to another key can be in another row's way.
            if (!cur || nk.columns.every((c) => (cur[c] ?? null) === (w.row[c] ?? null))) continue
            await s.run(`UPDATE ${q(nk.table)} SET ${q(nk.park.column)} = ?, updated_at = '#' WHERE id = ?`, [
              nk.park.value === 'null' ? null : parkedValue(w.id),
              w.id,
            ])
            parked.add(w.name)
          }
          while (parked.size > 0 && waitingRows.length > 0 && (await pass())) {
            // until nothing changes
          }
        }
        for (const w of waitingRows) outcomes.set(w.name, { kind: 'held', reason: 'parent_unknown', detail: KEY_TAKEN_DETAIL })
        const undo = [...parked].filter((n) => outcomes.get(n)?.kind !== 'written')
        if (undo.length > 0) throw new UndoTable(undo)
      })
      return { outcomes, retry: [] as string[] }
    } catch (err) {
      if (err instanceof UndoTable) return { outcomes, retry: err.names }
      throw err
    }
  }

  const written: Write[] = []
  const groups: Write[][] = []
  for (const w of byOrder()) {
    const g = groups[groups.length - 1]
    if (g && g[0].table === w.table) g.push(w)
    else groups.push([w])
  }
  for (const group of groups) {
    const nk = NATURAL_KEYS.find((k) => k.table === group[0].table) ?? null
    // Parked rows whose write failed: left on their keys in the next attempt. Each attempt adds one, so this ends.
    const pinned = new Set<string>()
    for (;;) {
      const { outcomes, retry } = await writeTable(group, nk, pinned)
      if (retry.length > 0) {
        for (const n of retry) pinned.add(n)
        continue
      }
      for (const w of group) {
        const o = outcomes.get(w.name)!
        if (o.kind === 'written') written.push(w)
        else {
          hold(w.rec, w.table, w.id, o.reason, o.detail, w.firstSeenAt)
          unknownParents.add(w.name)
        }
      }
      break
    }
  }

  // --- the task_completions fold (8.5), after writing --------------------------
  // One row per task, member and household day (done or skipped, as the app
  // records them): keep a done row over a skip, then the smaller id. Each
  // (task, member) pair a written row touches is read once, and each instant
  // is turned into a household day once.
  const completions = written.filter((w) => w.table === 'task_completions' && w.row.task_id !== null)
  if (completions.length > 0) {
    const tz = (await t.get<{ timezone: string }>('SELECT timezone FROM households'))?.timezone ?? 'UTC'
    const days = new Map<string, string>()
    const dayOf = (iso: unknown) => {
      const k = String(iso)
      let d = days.get(k)
      if (d === undefined) {
        d = householdDay(iso, tz)
        days.set(k, d)
      }
      return d
    }
    const rank = (status: unknown) => (status === 'done' ? 0 : 1)
    const writtenIds = new Set(completions.map((w) => w.id))
    const pairs = new Map<string, { task: string; member: string }>()
    for (const w of completions) pairs.set(JSON.stringify([w.row.task_id, w.row.member_id]), { task: String(w.row.task_id), member: String(w.row.member_id) })
    for (const { task, member } of pairs.values()) {
      const rows = await t.all<{ id: string; completed_at: string; status: string }>(
        'SELECT id, completed_at, status FROM task_completions WHERE task_id = ? AND member_id = ?',
        [task, member]
      )
      const byDay = new Map<string, typeof rows>()
      for (const r of rows) {
        const day = dayOf(r.completed_at)
        const list = byDay.get(day)
        if (list) list.push(r)
        else byDay.set(day, [r])
      }
      for (const group of byDay.values()) {
        if (group.length < 2 || !group.some((r) => writtenIds.has(r.id))) continue
        group.sort((a, b) => rank(a.status) - rank(b.status) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        const [keep] = await contenders('task_completions', group)
        for (const r of group) {
          if (r === keep) continue
          lost.add(recordName('task_completions', r.id))
          folds.push({ table: 'task_completions', loser: r.id, winner: keep.id })
          await t.run('DELETE FROM task_completions WHERE id = ?', [r.id])
        }
      }
    }
  }

  // A row moved off a deleted row whose version was not written (it waits in
  // quarantine): it keeps a reference that holds (none, when the new master is not
  // here after all), and the adjustment is not pushed (8.2 step 5).
  const movedOnly: { table: string; id: string }[] = []
  if (moved.size > 0) {
    const writtenNames = new Set(written.map((w) => w.name))
    for (const name of moved) {
      if (writtenNames.has(name) || lost.has(name)) continue
      const id = parseRecordName(name)!.rowId
      const cur = await localRow('events', id)
      if (!cur) continue
      const v = cur.recurrence_parent_id
      if (v !== null && v !== undefined && !(await rowExists('events', String(v))) && (await setMaster(id, null, cur.updated_at))) detached[name] = String(v)
      movedOnly.push({ table: 'events', id })
    }
  }

  // Overrides held without their master (sync.detached, #289). Every version this batch
  // saw of such a row settles its entry first: a written version (with a master or
  // none) ends it, and a newer version held in quarantine names the master it keeps.
  // Then one whose master is here takes it back, which is not pushed (the cloud's
  // version names it already); one whose master is known to be deleted goes with it
  // (the orphan rule, 8.4), and its deletion is pushed. An entry also goes once its
  // row is gone or has a master again.
  const writtenNow = new Set(written.map((w) => w.name))
  for (const name of Object.keys(detached)) {
    if (writtenNow.has(name)) {
      delete detached[name]
      continue
    }
    const held = quarantineOut.get(name)
    if (!held || !waiting(name)) continue
    let master: unknown
    try {
      master = (JSON.parse(held.data) as Record<string, unknown>).recurrence_parent_id
    } catch {
      continue
    }
    if (typeof master === 'string') detached[name] = master
    else if (master === null) delete detached[name]
  }
  for (const [name, master] of Object.entries(detached)) {
    const id = parseRecordName(name)?.rowId
    const cur = id === undefined ? null : await localRow('events', id)
    if (!cur || (cur.recurrence_parent_id !== null && cur.recurrence_parent_id !== undefined)) {
      delete detached[name]
      continue
    }
    const masterName = recordName('events', master)
    if (await rowExists('events', master)) {
      if (await setMaster(id!, master, cur.updated_at)) {
        delete detached[name]
        movedOnly.push({ table: 'events', id: id! })
      }
      continue
    }
    const k = await knownOf(masterName)
    if ((k?.deleted === true && !waiting(masterName)) || lost.has(masterName) || pending.get(masterName) === 'D') {
      await t.run('DELETE FROM events WHERE id = ?', [id!])
      delete detached[name]
      // Its deletion is pushed: not an adjustment to drop.
      for (let i = movedOnly.length - 1; i >= 0; i--) if (movedOnly[i].id === id) movedOnly.splice(i, 1)
    }
  }
  if (JSON.stringify(detached) !== detachedAtStart) {
    if (Object.keys(detached).length === 0) await kvDelete(t, KV_KEYS.syncDetached)
    else await kvWriteJson(t, KV_KEYS.syncDetached, detached)
  }

  for (const [name, choice] of Object.entries(otherMasters)) {
    const cur = await localRow('events', parseRecordName(name)!.rowId)
    if (cur?.recurrence_parent_id !== choice.master || !(await rowExists('events', choice.other))) delete otherMasters[name]
  }
  if (JSON.stringify(otherMasters) !== otherMastersAtStart) {
    if (Object.keys(otherMasters).length === 0) await kvDelete(t, KV_KEYS.syncOtherMasters)
    else await kvWriteJson(t, KV_KEYS.syncOtherMasters, otherMasters)
  }

  // --- repeating events (8.11 rules 3 to 7), after writing -----------------------
  for (const w of written) {
    if (w.table !== 'events') continue
    seriesChanges.received.set(w.id, seriesVersion(w.received))
    if (mergedHere.has(w.id)) pushLocal.push(w.id)
    const was = seriesVersion(w.before)
    // Also one that does not repeat: a split can make that.
    if (!w.before && seriesLineage(w.id).day !== null) seriesChanges.arrived.add(w.id)
    if (seriesVersion(w.row)) {
      if (was) seriesChanges.before.set(w.id, was)
    } else if (w.row.recurrence_parent_id !== null && (w.before?.recurrence_parent_id !== w.row.recurrence_parent_id || w.before?.original_start !== w.row.original_start)) {
      seriesChanges.placed.add(w.id)
    }
  }
  for (const name of [...moved, ...movedOnly.map((m) => recordName(m.table, m.id))]) seriesChanges.placed.add(parseRecordName(name)!.rowId)
  const waits = (id: string) => !writtenNow.has(recordName('events', id)) && waiting(recordName('events', id))
  // A split that is sent in two requests: its new series is here, the end of the old one is still to come. What this
  // device did to the old one meanwhile is merged with the version that the split was made from.
  const splitHere = new Set([...seriesChanges.arrived].map((id) => seriesLineage(id).root))
  for (const [name, op] of pending) {
    const p = parseRecordName(name)
    if (p?.table !== 'events' || op === 'D' || seriesChanges.received.has(p.rowId) || !splitHere.has(seriesLineage(p.rowId).root)) continue
    const [mine, base] = [seriesVersion(await localRow('events', p.rowId)), seriesBase[p.rowId]]
    const rest = mine && base ? mergeSeries(base, mine, base).rest : null
    if (rest) seriesChanges.merged.set(p.rowId, { rest, wonHere: true })
  }
  for (const id of [...seriesChanges.merged.keys()]) if (waits(id)) seriesChanges.merged.delete(id)
  // The events that iCloud had before this batch, with the device that sent them.
  const sentBy = new Map(
    seriesChanges.arrived.size + seriesChanges.merged.size + seriesChanges.deleted.size === 0
      ? []
      : (await t.all<{ row_id: string; stamp: string }>(`SELECT row_id, stamp FROM sync_records WHERE table_name = 'events' AND deleted = 0`)).map((r) => [r.row_id, stampDevice(r.stamp)] as const)
  )
  await settleSeries(t, seriesChanges, {
    waiting: waits,
    contenders: (rows) => contenders('events', rows),
    known: (id) => id in seriesBase || sentBy.has(id),
    late: (id) => input.afterUpload === true || quarantinedAtStart.has(recordName('events', id)),
    own: (id) => pending.has(recordName('events', id)) || sentBy.get(id) === env.deviceId,
    removed: (id, winner) => {
      lost.add(recordName('events', id))
      if (winner !== undefined) folds.push({ table: 'events', loser: id, winner })
    },
  })

  // --- foreign_key_check must be empty -----------------------------------------
  const broken = await t.all<{ table: string; rowid: number | null }>('PRAGMA foreign_key_check')
  if (broken.length > 0) {
    const names: string[] = []
    for (const b of broken) {
      const r = b.rowid === null ? null : await t.get<{ id: string }>(`SELECT id FROM ${q(b.table)} WHERE rowid = ?`, [b.rowid])
      if (r) names.push(recordName(b.table, r.id))
    }
    throw new ForeignKeyCheckError(names)
  }

  // --- step 6: bookkeeping ------------------------------------------------------
  const touched = (
    await t.all<{ table_name: string }>('SELECT DISTINCT table_name FROM change_log WHERE seq > ?', [startSeq])
  ).map((r) => r.table_name)
  for (const w of written) if (!touched.includes(w.table)) touched.push(w.table)

  // Echo removal by identity: a row exactly as received loses the entries this batch logged for it.
  const echoes: { table: string; id: string }[] = []
  for (const w of written) {
    const current = await localRow(w.table, w.id)
    if (current && sameRow(w.table, current, w.received)) echoes.push({ table: w.table, id: w.id })
    await upsertKnown(w.name, w.rec.changeTag, w.rec.systemFields, w.stamp)
    release(w.name)
  }
  await deleteLogEntries(t, echoes, { above: startSeq })
  // A derived deletion (above) stays only while its record still goes with a deleted parent
  // here (#321): a version written (under parents that hold) drops it, and so does a version
  // held in quarantine for another reason (a stricter build, a parent not here yet), whether
  // this batch held it or it was held already, that references no deleted row. One the orphan
  // rule holds again keeps it. Settled to a fixpoint: a parent whose own derived deletion is
  // dropped here (a moved override waiting for its new master) is not deleted, so its member
  // rows keep theirs no longer either.
  {
    const atStart = new Map(quarantineAtStart.map((e) => [e.record_name, { table: e.table_name, data: e.data, shape: e.shape }]))
    const dropped = new Set([...derived].filter((name) => writtenNow.has(name)))
    for (let changed = true; changed; ) {
      changed = false
      for (const name of derived) {
        if (dropped.has(name) || heldOrphans.has(name)) continue
        const held = quarantineOut.get(name) ?? (quarantineDrop.has(name) ? undefined : atStart.get(name))
        if (!held) continue
        let goes = false
        for (const p of await cascadeParentsOf(held.table, held.data, held.shape)) {
          if (!writtenNow.has(p) && !dropped.has(p) && (heldOrphans.has(p) || (await knownDeleted(p)))) {
            goes = true
            break
          }
        }
        if (!goes) {
          dropped.add(name)
          changed = true
        }
      }
    }
    for (const name of dropped) {
      dropEntries.add(name)
      // Not written: the record is only in quarantine here now, like one that has just arrived. With its entry in
      // sync_records left, the next recheck would take the held version for this device's own and drop it (8.3 rule 1).
      const p = parseRecordName(name)
      if (!p || writtenNow.has(name) || known.get(name)?.deleted !== false || (await rowExists(p.table, p.rowId))) continue
      await t.run('DELETE FROM sync_records WHERE table_name = ? AND row_id = ?', [p.table, p.rowId])
      known.set(name, null)
    }
  }
  const named = (names: Iterable<string>) =>
    [...names].map((n) => parseRecordName(n)!).map((p) => ({ table: p.table, id: p.rowId }))
  await deleteLogEntries(t, named(dropEntries), { upTo: dropUpTo })
  await deleteLogEntries(t, movedOnly, { above: startSeq })
  const goneAsReceived: { table: string; id: string }[] = []
  for (const r of named(deletedAsReceived)) if (!(await rowExists(r.table, r.id))) goneAsReceived.push(r)
  await deleteLogEntries(t, goneAsReceived, { above: startSeq })
  for (const id of pushLocal) if (await rowExists('events', id)) await t.run(`INSERT INTO change_log (table_name, row_id, op) VALUES ('events', ?, 'U')`, [id])
  for (const name of quarantineDrop) if (!quarantineOut.has(name)) await t.run('DELETE FROM sync_quarantine WHERE record_name = ?', [name])
  // The deletions this batch logged and leaves to the push are derived: they followed from a parent's (the
  // cascade of a received deletion or of a fold, the orphan rule), or the row lost a key or a fold (8.5). Noted,
  // so that a version of the row that arrives before they are sent is not taken for one a person here deleted
  // (step 4.1, #407, #411). A note goes with its deletion.
  const lostTo = new Map(folds.map((f) => [recordName(f.table, f.loser), recordName(f.table, f.winner)]))
  // A row that lost to one that now loses itself has lost to the new winner.
  for (const [name, winner] of Object.entries(followed.folds)) followed.folds[name] = lostTo.get(winner) ?? winner
  const replaceDone = input.mode === 'pull' && input.meta?.ready === 1
  let refetch = false
  const stillDeleting = new Set<string>()
  /** The tables of the deletions noted before this batch that still wait. */
  const waitingTables = new Set<string>()
  if (touched.length > 0 || Object.keys(followed.rows).length > 0) {
    for (const r of await t.all<{ table_name: string; row_id: string; seq: number }>(
      `SELECT c.table_name, c.row_id, c.seq FROM change_log c
         JOIN (SELECT max(seq) AS seq FROM change_log GROUP BY table_name, row_id) last ON last.seq = c.seq
        WHERE c.op = 'D'`
    )) {
      const name = recordName(r.table_name, r.row_id)
      stillDeleting.add(name)
      if (r.seq > startSeq) {
        followed.rows[name] = ''
        const winner = lostTo.get(name)
        if (winner === undefined) {
          delete followed.folds[name]
          delete followed.keys[name]
        } else {
          followed.folds[name] = winner
          // The key the two were merged under. One that loses again keeps the first: the winner may have another name now.
          if (r.table_name === 'pantry_items' && followed.keys[name] === undefined) {
            const key = (await localRow('pantry_items', parseRecordName(winner)!.rowId))?.name_key
            if (typeof key === 'string') followed.keys[name] = key
          }
        }
      } else if (name in followed.rows) {
        waitingTables.add(r.table_name)
        if (replaceDone) refetch = true
      }
    }
  }
  // A noted row came back because someone changed it, while noted deletions of rows that can go with it still wait: the
  // feed has the row alone, since nobody changed those (#425). Not during a Replace: the whole zone is read after it.
  if (input.mode === 'pull' && !refetch && waitingTables.size > 0 && input.meta?.ready !== 0) {
    const back = new Set([...derived].filter((name) => name in followed.rows && !stillDeleting.has(name)).map((name) => parseRecordName(name)!.table))
    if (back.size > 0 && !(await waitsForReplace(t))) {
      const above = new Set<string>()
      for (const queue = [...waitingTables]; queue.length > 0; ) {
        for (const fk of await foreignKeys(queue.pop()!)) {
          if (fk.on_delete.toUpperCase() !== 'CASCADE' || above.has(fk.table)) continue
          above.add(fk.table)
          queue.push(fk.table)
        }
      }
      refetch = [...back].some((table) => above.has(table))
    }
  }
  for (const name of Object.keys(followed.rows)) {
    if (stillDeleting.has(name)) continue
    delete followed.rows[name]
    delete followed.folds[name]
    delete followed.keys[name]
  }
  if (JSON.stringify(followed) !== followedAtStart) await writeFollowedDeletions(t, followed)
  // Such a row is one until it is in iCloud with its parent (the push sees to that too), or gone here.
  if (left.size > 0) {
    const live = async (name: string) => (await knownOf(name))?.deleted === false
    const stay = new Set<string>()
    for (const name of left) {
      const p = parseRecordName(name)
      const row = p && isSyncTable(p.table) ? await localRow(p.table, p.rowId) : null
      if (!p || !row) continue
      let apart = !(await live(name))
      for (const fk of await foreignKeys(p.table)) {
        if (apart || fk.on_delete.toUpperCase() !== 'CASCADE' || !row[fk.from]) continue
        const parent = recordName(fk.table, String(row[fk.from]))
        apart = left.has(parent) || !(await live(parent))
      }
      if (apart) stay.add(name)
    }
    if (JSON.stringify([...stay].sort()) !== leftAtStart) await writeReplaceLeft(t, stay)
  }
  for (const e of quarantineOut.values()) {
    await t.run(
      `INSERT INTO sync_quarantine (record_name, table_name, row_id, reason, detail, shape, stamp, change_tag, system_fields, data, first_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (record_name) DO UPDATE SET table_name = excluded.table_name, row_id = excluded.row_id,
         reason = excluded.reason, detail = excluded.detail, shape = excluded.shape, stamp = excluded.stamp,
         change_tag = excluded.change_tag, system_fields = excluded.system_fields, data = excluded.data`,
      [e.name, e.table, e.rowId, e.reason, e.detail, e.shape, e.stamp, e.changeTag, e.systemFields, e.data, e.firstSeenAt ?? nowIso]
    )
  }

  await noteSeriesBase(t, seriesChanges.received)

  return {
    paused: null,
    touched,
    applied: written.length + deletedAsReceived.length,
    quarantined: [...quarantineOut.keys()],
    folds,
    masterChoices,
    refetch,
  }
}

/** The fields of a pantry row that a fold merges (8.5). */
const pantryFields = (row: BackupRow): PantryFields => ({
  quantity: (row.quantity ?? null) as string | null,
  unit: (row.unit ?? null) as string | null,
  category: (row.category ?? null) as string | null,
  expires_on: (row.expires_on ?? null) as string | null,
  is_staple: row.is_staple === 1,
})

/** Thrown inside a table's savepoint to undo its writes: these parked rows could not be written. */
class UndoTable extends Error {
  readonly names: string[]
  constructor(names: string[]) {
    super('undo the table')
    this.names = names
  }
}

/**
 * Write `row` (every column of `table`) exactly as given: insert it, or update
 * the row with its id; a row that is already so is not touched. The touch
 * trigger replaces updated_at when an update leaves it as it was, which would
 * make two devices that write the same version store different rows; so a row
 * whose updated_at stays while other columns change has its updated_at moved
 * aside first.
 *
 * Without reading the row first: an insert, or an update that changes
 * updated_at too (a pulled newer version), is one statement. Only when that
 * statement changed nothing is the row checked for the other case.
 */
async function putRow(d: Driver, table: string, row: BackupRow): Promise<void> {
  const cols = Object.keys(row)
  const values = cols.map((c) => row[c] as SqlValue)
  const differs = `(${cols.map((c) => `${q(table)}.${q(c)}`).join(', ')}) IS NOT (${cols.map((c) => `excluded.${q(c)}`).join(', ')})`
  const upsert = (when: string) =>
    `INSERT INTO ${q(table)} (${cols.map(q).join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ` +
    `ON CONFLICT (id) DO UPDATE SET ${cols.filter((c) => c !== 'id').map((c) => `${q(c)} = excluded.${q(c)}`).join(', ')} WHERE ${when}`
  if (!cols.includes('updated_at')) {
    await d.run(upsert(differs), values)
    return
  }
  const { changes } = await d.run(upsert(`${differs} AND ${q(table)}.updated_at IS NOT excluded.updated_at`), values)
  if (changes > 0) return
  // The row is already as given, or only columns besides updated_at change.
  const moved = await d.run(
    `UPDATE ${q(table)} SET updated_at = '#' WHERE id = ? AND updated_at IS ? AND (${cols.map(q).join(', ')}) IS NOT (${cols.map(() => '?').join(', ')})`,
    [row.id as SqlValue, row.updated_at as SqlValue, ...values]
  )
  if (moved.changes > 0) await d.run(upsert(differs), values)
}

/** members.deleted_at of a decoded row that is a valid instant, else null (the row may be one that failed validation). */
function removalOf(data: unknown): string | null {
  if (!isPlainObject(data)) return null
  const v = data.deleted_at
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(v) ? v : null
}

/** True when `a` and `b` have the same columns with the same values. */
/**
 * A record's row at this build's shape, for comparing with the local row: a row of an older shape lacks the
 * columns its row upgrades add, so it would never match. The row as received when it cannot be upgraded (the
 * validator then holds the record).
 */
function atCodecShape(table: string, data: Record<string, unknown>, shape: number, codec: SyncCodec): Record<string, unknown> {
  try {
    return upgradeRow(table, data, shape, codec)
  } catch {
    return data
  }
}

function sameColumns(a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>): boolean {
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  return keys.every((k) => k in b && (a[k] ?? null) === (b[k] ?? null))
}

/** True when `current` equals `received` column by column; a recomputed pantry name_key is not a difference. */
function sameRow(table: string, current: BackupRow, received: BackupRow): boolean {
  for (const [c, v] of Object.entries(current)) {
    if (table === 'pantry_items' && c === 'name_key') continue
    if ((received[c] ?? null) !== (v ?? null)) return false
  }
  return true
}
