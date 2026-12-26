/**
 * A row to a `Row` record and back (docs/specs/household-sync.md 4.1, 8.7).
 *
 * Record name '<table>:<row id>', plain fields t, rid, shape, stamp, and the
 * raw SQLite row as JSON in `data` (encryptedValues), exactly as a backup
 * stores it.
 *
 * Sync shape, not schema version: `shape` is SYNC_SHAPE_VERSION, which changes
 * only when the synced data changes (a synced table gains, loses or changes a
 * column or a CHECK, or a table joins the synced set). Device-only migrations
 * (v10) bump SCHEMA_VERSION but not the shape, so they never pause other
 * devices. lib/sync/shape.test.ts pins the synced tables of each shape. Shape
 * 2 is schema v11 (meal planner depth): meals gained extra_dishes,
 * first_dish_id and member_ids, and meal_series joined the synced set. Shape 3
 * (household sync phase 5, section 9) adds albums and media to the synced set,
 * with their files as `File` records (./files.ts); no column changed, and the
 * v12 step (sync_files) is device-only. Shape 4 is schema v13 (task pictures):
 * tasks gained icon, events countdown and lists color. Shape 5 is schema v14
 * (list sections): list_items gained is_section and section_id.
 *
 * Row upgrades: a record from an older shape is upgraded with
 * SYNC_ROW_UPGRADES[shape], a function of one row (the migrations.ts house
 * rule). No record is older than shape 1, so the v1 to v9 backup steps never
 * apply to sync.
 */
import { isValidRecordName } from '../db/row-validator'
import { SYNCED_TABLES, v11MealRow, v13Row, v14Row, type SyncedTable } from '../db/migrations'
import type { RemoteRecord, RowFields } from './types'

/** The sync protocol (record layout, stamp format). Meta.proto above it pauses the device. */
export const SYNC_PROTOCOL_VERSION = 1

/** The sync shape this build writes and understands (8.7). */
export const SYNC_SHAPE_VERSION = 5

/** The shape at which albums and media joined the synced set (phase 5, section 9). */
export const MEDIA_SYNC_SHAPE = 3

export type RowUpgrade = (table: string, row: Record<string, unknown>) => Record<string, unknown>

/**
 * SYNC_ROW_UPGRADES[n] turns a row of shape n-1 into shape n. Every shape bump
 * that changes a synced table adds its entry here, the same function its
 * migration and its BACKUP_UPGRADES step apply (migrations.ts header).
 */
export const SYNC_ROW_UPGRADES: Readonly<Record<number, RowUpgrade>> = {
  // Schema v11: a meals row gets extra_dishes '[]', first_dish_id NULL and
  // member_ids '[]' (v11MealRow, which the v11 migration and BACKUP_UPGRADES[11]
  // apply too). No other shape 1 table changed; meal_series is new in shape 2,
  // so no shape 1 record of it exists.
  2: (table, row) => (table === 'meals' ? v11MealRow(row) : row),
  // Shape 3 added albums and media to the synced set and changed no column of a
  // shape 2 table, so no shape 2 record changes; no shape 2 record of albums or
  // media exists.
  3: (_table, row) => row,
  // Schema v13: a tasks row gets icon NULL, an events row countdown 0 and a
  // lists row color NULL (v13Row, which the v13 migration's defaults and
  // BACKUP_UPGRADES[13] give too). No other table changed.
  4: v13Row,
  // Schema v14: a list_items row gets is_section 0 and section_id NULL (v14Row,
  // which the v14 migration's defaults and BACKUP_UPGRADES[14] give too). No
  // other table changed.
  5: v14Row,
}

/**
 * The synced set, parents before children (foreign-key order): every logged
 * table. Shape 2 added meal_series (schema v11), which comes after its parents;
 * shape 3 added albums and media, which joined with their files in phase 5
 * (section 9). Until then their change_log entries waited; the first cycle of a
 * shape 3 build drops them and logs every albums or media row that is not in
 * iCloud once (./files.ts, the one-time upload). An album and its cover photo
 * reference each other; the push sends a pending pair in one atomic group
 * (./engine.ts, 8.1 step 2).
 */
export const SYNC_TABLES: readonly SyncedTable[] = SYNCED_TABLES

const SYNC_TABLE_SET: ReadonlySet<string> = new Set(SYNC_TABLES)

export function isSyncTable(table: string): table is SyncedTable {
  return SYNC_TABLE_SET.has(table)
}

/** Position of a table in foreign-key order (unknown tables last). */
export function tableOrder(table: string): number {
  const i = SYNC_TABLES.indexOf(table as SyncedTable)
  return i < 0 ? SYNC_TABLES.length : i
}

/** The shape and row upgrades an engine works with; tests swap them to play an older or newer build. */
export interface SyncCodec {
  shape: number
  upgrades: Readonly<Record<number, RowUpgrade>>
}

export const DEFAULT_CODEC: SyncCodec = { shape: SYNC_SHAPE_VERSION, upgrades: SYNC_ROW_UPGRADES }

export function recordName(table: string, rowId: string): string {
  return `${table}:${rowId}`
}

/** '<table>:<row id>' split at the first ':', or null. */
export function parseRecordName(name: string): { table: string; rowId: string } | null {
  const i = name.indexOf(':')
  if (i <= 0 || i === name.length - 1) return null
  return { table: name.slice(0, i), rowId: name.slice(i + 1) }
}

/**
 * A record holds at most 1 MB besides assets (4.1). The row JSON gets this
 * much, leaving room for the record name and the plain fields.
 */
export const MAX_ROW_DATA_BYTES = 1_000_000 - 4_096

/** UTF-8 byte length without allocating. */
export function utf8Bytes(text: string): number {
  let n = 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c < 0x80) n += 1
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        n += 4
        i++
      } else n += 3
    } else n += 3
  }
  return n
}

/** The fields of the Row record for `row` at this codec's shape. */
export function encodeRow(table: string, row: Record<string, unknown>, stamp: string, codec: SyncCodec = DEFAULT_CODEC): RowFields {
  return { t: table, rid: String(row.id), shape: codec.shape, stamp, data: JSON.stringify(row) }
}

/**
 * Why a row cannot be sent at all (8.1 step 3), or null: its record name is
 * not a valid CloudKit name (restore accepts any string id), or its record
 * would be over the size limit. Such a row is held back with a status message.
 */
export function holdBackReason(name: string, fields?: RowFields): 'badName' | 'tooLarge' | null {
  if (!isValidRecordName(name)) return 'badName'
  if (fields && utf8Bytes(fields.data) > MAX_ROW_DATA_BYTES) return 'tooLarge'
  return null
}

export interface DecodedRow {
  table: string
  rowId: string
  shape: number
  stamp: string
  /** The parsed row, not validated yet. */
  data: unknown
}

/**
 * Read a Row record's fields. Returns an error text (never row content) when
 * the fields do not fit the protocol: the record is then quarantined as
 * invalid.
 */
export function readRowRecord(rec: RemoteRecord): DecodedRow | { error: string; table: string; rowId: string } {
  const named = parseRecordName(rec.name)
  const table = named?.table ?? (typeof rec.fields.t === 'string' ? rec.fields.t : '?')
  const rowId = named?.rowId ?? (typeof rec.fields.rid === 'string' ? rec.fields.rid : '?')
  const fail = (error: string) => ({ error, table, rowId })
  const { t, rid, shape, stamp, data } = rec.fields
  if (!named) return fail('the record name is not <table>:<id>')
  if (t !== named.table || rid !== named.rowId) return fail('the record fields do not match its name')
  if (typeof shape !== 'number' || !Number.isInteger(shape) || shape < 1) return fail('the record has no valid shape')
  if (typeof stamp !== 'string') return fail('the record has no stamp')
  if (typeof data !== 'string') return fail('the record has no data')
  let parsed: unknown
  try {
    parsed = JSON.parse(data)
  } catch {
    return fail('the record data is not JSON')
  }
  return { table: named.table, rowId: named.rowId, shape, stamp, data: parsed }
}

/** `row` of shape `from` upgraded to the codec's shape (8.7); identity at the same shape. */
export function upgradeRow(table: string, row: Record<string, unknown>, from: number, codec: SyncCodec = DEFAULT_CODEC): Record<string, unknown> {
  let out = row
  for (let v = from + 1; v <= codec.shape; v++) {
    const step = codec.upgrades[v]
    if (!step) throw new Error(`no sync row upgrade to shape ${v}`)
    out = step(table, out)
  }
  return out
}
