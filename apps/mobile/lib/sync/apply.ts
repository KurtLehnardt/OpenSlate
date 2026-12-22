/**
 * The apply pipeline (docs/specs/household-sync.md 8.2 steps 2 to 6, 8.3 to
 * 8.6): every remote record this device writes goes through it, whether it
 * came from a pull, a push conflict, a full fetch after an expired token
 * (reconcile) or a join.
 *
 * A pull resolves before it writes. Unique keys and references, which SQLite
 * would reject for a whole statement or transaction, are resolved before any
 * row is upserted, on the buffered records and the local rows left after the
 * batch's deletions; a CHECK is caught per row by a savepoint. A record that
 * cannot be written yet is held in the device-only quarantine, never skipped
 * for good and never turned into a delete.
 *
 * applyBatch runs inside the caller's transaction (which has already checked
 * the sync epoch or the join token) and writes data, bookkeeping and
 * quarantine together, so a crash repeats the whole batch.
 */
import type { Driver, SqlValue } from '../db/driver'
import { foldDuplicates, type PantryFields } from '../db/pantry-keys'
import { BackupError, columnsOf, validateRow, type BackupRow, type ColumnInfo } from '../db/row-validator'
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
import { decide, keyWinner, localStamp, NATURAL_KEYS, type Decision } from './merge'
import { addMs, isStamp, makeStamp, maxIso, stampTime } from './stamps'
import type { PauseReason } from './state'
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
}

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
function householdDay(iso: unknown, tz: string): string {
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
 * Apply one batch: gate, deletions, the conflict rule, validation and
 * quarantine, natural keys, references, the writes, the task_completions fold,
 * foreign_key_check, then echo removal, sync_records and quarantine
 * bookkeeping. Call inside a transaction. Throws ForeignKeyCheckError when
 * the writes left a broken reference (the caller rolls back and retries).
 */
export async function applyBatch(t: Driver, env: ApplyEnv, input: ApplyInput): Promise<ApplyResult> {
  const nowIso = env.now().toISOString()
  const household = await t.get<{ id: string }>('SELECT id FROM households')
  if (input.mode !== 'join') {
    const paused = gate(input, household?.id ?? null, env.codec)
    if (paused) return { paused, touched: [], applied: 0, quarantined: [] }
  }

  const startSeq = (await t.get<{ s: number }>('SELECT coalesce(max(seq), 0) AS s FROM change_log'))!.s
  const dropUpTo = input.dropUpTo ?? startSeq
  await t.exec('PRAGMA defer_foreign_keys = ON')

  // --- state this batch reads -------------------------------------------------
  const known = new Map<string, Known>()
  for (const r of await t.all<{
    table_name: string
    row_id: string
    change_tag: string | null
    system_fields: string | null
    stamp: string
    deleted: number
  }>('SELECT table_name, row_id, change_tag, system_fields, stamp, deleted FROM sync_records')) {
    known.set(recordName(r.table_name, r.row_id), {
      changeTag: r.change_tag,
      systemFields: r.system_fields,
      stamp: r.stamp,
      deleted: r.deleted === 1,
    })
  }
  const pending = new Map<string, 'I' | 'U' | 'D'>()
  for (const r of await t.all<{ table_name: string; row_id: string; op: 'I' | 'U' | 'D' }>(
    `SELECT c.table_name, c.row_id, c.op FROM change_log c
      WHERE c.seq = (SELECT max(seq) FROM change_log x WHERE x.table_name = c.table_name AND x.row_id = c.row_id AND x.seq <= ?)`,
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
  const foreignKeys = async (table: string) => {
    let f = fkCache.get(table)
    if (!f) {
      f = await t.all<ForeignKey>(`PRAGMA foreign_key_list(${q(table)})`)
      fkCache.set(table, f)
    }
    return f
  }
  const localRow = (table: string, id: string) => t.get<BackupRow>(`SELECT * FROM ${q(table)} WHERE id = ?`, [id])
  const rowExists = async (table: string, id: string) => !!(await t.get(`SELECT 1 AS x FROM ${q(table)} WHERE id = ?`, [id]))

  const quarantineOut = new Map<string, QuarantineEntry>()
  const quarantineDrop = new Set<string>()
  const dropEntries = new Set<string>()
  const lost = new Set<string>()
  const toWrite = new Map<string, Write>()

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
  const candidates: Candidate[] = input.records.map((rec) => ({ rec, firstSeenAt: null }))
  for (const e of await t.all<{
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
  }>('SELECT * FROM sync_quarantine')) {
    if (recordNames.has(e.record_name) || deletionNames.has(e.record_name)) continue
    if (input.mode === 'reconcile' && input.zoneNames && !input.zoneNames.has(e.record_name)) {
      // The feed that would have reported the deletion has expired (8.4).
      quarantineDrop.add(e.record_name)
      continue
    }
    if (e.reason !== 'parent_unknown' && !(e.reason === 'invalid' && env.recheckInvalid)) continue
    // The stamp check of 8.6: a stale entry would revert the row to an older version.
    const k = known.get(e.record_name)
    if (k && !(e.stamp > k.stamp)) {
      quarantineDrop.add(e.record_name)
      continue
    }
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

  // --- step 5 (first part): deletions, children first ---------------------------
  const deletedAsReceived: string[] = []
  const deletions = [...deletionNames]
    .map((name) => ({ name, p: parseRecordName(name) }))
    .filter((x): x is { name: string; p: { table: string; rowId: string } } => !!x.p && isSyncTable(x.p.table) && x.p.table !== 'households')
    .sort((a, b) => tableOrder(b.p.table) - tableOrder(a.p.table))
  for (const { name, p } of deletions) {
    await t.run(`DELETE FROM ${q(p.table)} WHERE id = ?`, [p.rowId])
    // Delete wins over a pending local edit (8.4).
    await t.run('DELETE FROM change_log WHERE table_name = ? AND row_id = ? AND seq <= ?', [p.table, p.rowId, startSeq])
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
    const k = known.get(rec.name)
    const local = await localRow(table, rowId)
    const decision = decide({
      remote: { changeTag: rec.changeTag, stamp },
      known: k ? { changeTag: k.changeTag, stamp: k.stamp, deleted: k.deleted } : null,
      localUpdatedAt: local?.updated_at,
      localExists: !!local,
      pendingOp: pending.get(rec.name) ?? null,
      deviceId: env.deviceId,
    })
    if (decision === 'own' || decision === 'local_delete') {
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
      if (decision === 'remote_wins') dropEntries.add(rec.name)
      if (decision === 'local_wins') await upsertKnown(rec.name, rec.changeTag, rec.systemFields, stamp)
      continue
    }

    if (decision === 'local_wins') {
      // Keep the local edit; the next push overwrites R without another conflict.
      await upsertKnown(rec.name, rec.changeTag, rec.systemFields, stamp)
      release(rec.name)
      if (table === 'members' && local && local.deleted_at === null && typeof row.deleted_at === 'string') {
        // Sticky removal (8.4): the local version wins and R was removed.
        await t.run('UPDATE members SET deleted_at = ? WHERE id = ?', [row.deleted_at, rowId])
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
    }
    toWrite.set(rec.name, { name: rec.name, table, id: rowId, row, received, rec, stamp, decision, firstSeenAt: c.firstSeenAt })
  }

  // --- step 4.2: natural keys, after this batch's deletions --------------------
  const versionStamp = (table: string, row: BackupRow): string => {
    const name = recordName(table, String(row.id))
    const k = known.get(name)
    const op = pending.get(name)
    if ((op === 'I' || op === 'U') || !k || k.deleted) return localStamp(row.updated_at, k?.stamp, env.deviceId)
    return k.stamp
  }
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

  for (const nk of NATURAL_KEYS) {
    const done = new Set<string>()
    for (const w of [...toWrite.values()].filter((x) => x.table === nk.table)) {
      if (!toWrite.has(w.name)) continue
      const key = nk.columns.map((c) => w.row[c])
      if (key.some((v) => v === null || v === undefined)) continue
      const keyText = JSON.stringify(key)
      if (done.has(keyText)) continue
      done.add(keyText)
      const incoming = [...toWrite.values()].filter(
        (x) => x.table === nk.table && JSON.stringify(nk.columns.map((c) => x.row[c])) === keyText
      )
      // A local row with an incoming version is represented by that version (which may move it to another key).
      const incomingIds = new Set([...toWrite.values()].filter((x) => x.table === nk.table).map((x) => x.id))
      const locals = (
        await t.all<BackupRow>(
          `SELECT * FROM ${q(nk.table)} WHERE ${nk.columns.map((c) => `${q(c)} = ?`).join(' AND ')}`,
          key as SqlValue[]
        )
      ).filter((r) => !incomingIds.has(String(r.id)))
      if (incoming.length + locals.length < 2) continue

      if (nk.rule === 'pantry_fold') {
        type Holder = { id: string; created_at: unknown; updated_at: unknown; row: BackupRow; w: Write | null }
        const holders: Holder[] = [
          ...incoming.map((x) => ({ id: x.id, created_at: x.row.created_at, updated_at: x.row.updated_at, row: x.row, w: x })),
          ...locals.map((r) => ({ id: String(r.id), created_at: r.created_at, updated_at: r.updated_at, row: r, w: null })),
        ]
        const fieldsOf = (h: Holder): PantryFields => ({
          quantity: (h.row.quantity ?? null) as string | null,
          unit: (h.row.unit ?? null) as string | null,
          category: (h.row.category ?? null) as string | null,
          expires_on: (h.row.expires_on ?? null) as string | null,
          is_staple: h.row.is_staple === 1,
        })
        const { survivor, fields, losers } = foldDuplicates(holders, fieldsOf)
        for (const l of losers) {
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
        else {
          await t.run(
            `UPDATE pantry_items SET quantity = ?, unit = ?, category = ?, expires_on = ?, is_staple = ?, updated_at = ? WHERE id = ?`,
            [merged.quantity, merged.unit, merged.category, merged.expires_on, merged.is_staple, merged.updated_at, survivor.id]
          )
        }
        continue
      }

      const holders = [
        ...incoming.map((x) => ({ id: x.id, stamp: x.stamp, w: x as Write | null })),
        ...locals.map((r) => ({ id: String(r.id), stamp: versionStamp(nk.table, r), w: null as Write | null })),
      ]
      const winner = keyWinner(nk.rule, holders)
      for (const h of holders) {
        if (h === winner) continue
        if (h.w) await loseIncoming(h.w)
        else await loseLocal(nk.table, h.id)
      }
    }
  }

  // --- step 4.3: references, until nothing changes -----------------------------
  const unknownParents = new Set<string>(quarantineOut.keys())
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
        // or this device deleted it and has not pushed the deletion yet.
        if (!unknownParents.has(parent) && (lost.has(parent) || known.get(parent)?.deleted || pending.get(parent) === 'D')) {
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
  const written: Write[] = []
  for (const w of byOrder()) {
    let blocked: string | null = null
    for (const fk of await foreignKeys(w.table)) {
      const v = w.row[fk.from]
      if (v === null || v === undefined || !unknownParents.has(recordName(fk.table, String(v)))) continue
      // A parent whose write failed just now: the child waits, unless an older version of the parent is here.
      if (!(await rowExists(fk.table, String(v)))) blocked = fk.table
    }
    if (blocked) {
      hold(w.rec, w.table, w.id, 'parent_unknown', `waiting for its ${blocked.replace(/_/g, ' ')} row`, w.firstSeenAt)
      unknownParents.add(w.name)
      continue
    }
    const cols = Object.keys(w.row)
    const sql =
      `INSERT INTO ${q(w.table)} (${cols.map(q).join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ` +
      `ON CONFLICT (id) DO UPDATE SET ${cols.filter((c) => c !== 'id').map((c) => `${q(c)} = excluded.${q(c)}`).join(', ')}`
    try {
      await t.tx((s) => s.run(sql, cols.map((c) => w.row[c] as SqlValue)))
      written.push(w)
    } catch (err) {
      const msg = err instanceof Error ? err.message.split('\n')[0] : String(err)
      hold(w.rec, w.table, w.id, 'invalid', `this device's database refused it (${msg.slice(0, 120)})`, w.firstSeenAt)
      unknownParents.add(w.name)
    }
  }

  // --- the task_completions fold (8.5), after writing --------------------------
  const completions = written.filter((w) => w.table === 'task_completions' && w.row.status === 'done' && w.row.task_id !== null)
  if (completions.length > 0) {
    const tz = (await t.get<{ timezone: string }>('SELECT timezone FROM households'))?.timezone ?? 'UTC'
    for (const w of completions) {
      if (!(await rowExists('task_completions', w.id))) continue
      const day = householdDay(w.row.completed_at, tz)
      const same = (
        await t.all<{ id: string; completed_at: string }>(
          `SELECT id, completed_at FROM task_completions WHERE task_id = ? AND member_id = ? AND status = 'done' AND id <> ?`,
          [w.row.task_id as string, w.row.member_id as string, w.id]
        )
      ).filter((o) => householdDay(o.completed_at, tz) === day)
      if (same.length === 0) continue
      const ids = [w.id, ...same.map((o) => o.id)].sort()
      for (const id of ids.slice(1)) {
        lost.add(recordName('task_completions', id))
        await t.run('DELETE FROM task_completions WHERE id = ?', [id])
      }
    }
  }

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

  for (const w of written) {
    const current = await localRow(w.table, w.id)
    if (current && sameRow(w.table, current, w.received)) {
      // Echo removal by identity: the row is exactly as received.
      await t.run('DELETE FROM change_log WHERE table_name = ? AND row_id = ? AND seq > ?', [w.table, w.id, startSeq])
    }
    await upsertKnown(w.name, w.rec.changeTag, w.rec.systemFields, w.stamp)
    release(w.name)
  }
  for (const name of dropEntries) {
    const p = parseRecordName(name)!
    await t.run('DELETE FROM change_log WHERE table_name = ? AND row_id = ? AND seq <= ?', [p.table, p.rowId, dropUpTo])
  }
  for (const name of deletedAsReceived) {
    const p = parseRecordName(name)!
    if (!(await rowExists(p.table, p.rowId))) {
      await t.run('DELETE FROM change_log WHERE table_name = ? AND row_id = ? AND seq > ?', [p.table, p.rowId, startSeq])
    }
  }
  for (const name of quarantineDrop) if (!quarantineOut.has(name)) await t.run('DELETE FROM sync_quarantine WHERE record_name = ?', [name])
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

  return {
    paused: null,
    touched,
    applied: written.length + deletedAsReceived.length,
    quarantined: [...quarantineOut.keys()],
  }
}

/** True when `current` equals `received` column by column; a recomputed pantry name_key is not a difference. */
function sameRow(table: string, current: BackupRow, received: BackupRow): boolean {
  for (const [c, v] of Object.entries(current)) {
    if (table === 'pantry_items' && c === 'name_key') continue
    if ((received[c] ?? null) !== (v ?? null)) return false
  }
  return true
}
