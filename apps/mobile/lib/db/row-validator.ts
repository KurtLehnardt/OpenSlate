/**
 * The per-row checks of a restored backup, shared with household sync.
 *
 * validateBackup (./backup.ts) runs them on every row of a backup file, and
 * the sync engine (lib/sync/apply.ts) runs them on every row another device
 * sends (docs/specs/household-sync.md 8.6): column types against the live
 * schema, NUL stripping in free text, and the rules SQL cannot express
 * (timezone, exdates, reminder range, pantry keys and dates, list types, media
 * file names and dates, recipe source links, task scheduling, calendar
 * subscription addresses). The whole-backup rules (row limits, one shape per
 * table, the join-row back-fill) stay in validateBackup. Pure: no SecureStore,
 * no React Native, so the sync engine and its node tests can import it.
 */
import { assertTimeZone } from './repos/households'
import { isWallClock } from '../wallclock'
import { isDateKey, pantryNameKey } from '../pantry-key'
import { isListType } from '../list-types'
import { isTimeBlock } from '../time-blocks'
import { parseHHmm } from '../screensaver/sleep-window'
import { MAX_CAPTION_CHARS, isIsoUtc, isMediaType, isSafeMediaFileName } from '../media'
import { FILE_PREFIX, isSafeRewardImageName } from '../reward-image'
import { isStorableSourceUrl, MAX_SOURCE_URL_CHARS } from '../recipe-source-url'
import { isStorableFeedUrl } from '../external-calendar/ics/url'
import type { Driver } from './driver'

/** Thrown for any backup the importer refuses. `message` is fit to show the user. */
export class BackupError extends Error {
  /** For a damaged row: the short reason alone, without the "This backup is damaged" wording. */
  readonly detail: string | undefined
  constructor(message: string, detail?: string) {
    super(message)
    this.name = 'BackupError'
    this.detail = detail
  }
}

/** Largest accepted events.reminder_minutes: four weeks. */
export const MAX_REMINDER_MINUTES = 4 * 7 * 24 * 60

export type BackupRow = Record<string, string | number | null>

export interface ColumnInfo {
  name: string
  type: string
}

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k)

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * Columns of `table`, read from the live schema. `table` must be a known table
 * name (never one taken from a file or a record).
 */
export async function columnsOf(d: Driver, table: string): Promise<Map<string, ColumnInfo>> {
  const rows = await d.all<ColumnInfo>(`PRAGMA table_info("${table}")`)
  return new Map(rows.map((r) => [r.name, { name: r.name, type: r.type.toUpperCase() }]))
}

/** A BackupError for a damaged row; `detail` is the short reason alone (no row content), for sync. */
const damaged = (what: string) => new BackupError(`This backup is damaged: ${what}.`, what)

/**
 * The free-text columns, where a NUL character (U+0000) is stripped instead of
 * failing the restore: the driver refuses NUL in bound text (iOS would cut the
 * value at it), and a stray NUL in a name or a note is not worth losing the
 * whole backup. Every other text column (ids, keys, dates and times, enums,
 * JSON, urls, colors, zones) must not contain NUL: stripping there would
 * change what the value means, so the backup is refused as damaged.
 */
const FREE_TEXT_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  households: ['name'],
  members: ['name'],
  events: ['title', 'description', 'location'],
  tasks: ['title', 'description', 'category'],
  lists: ['name'],
  list_items: ['text'],
  recipes: ['title', 'description'],
  meals: ['title'],
  rewards: ['title', 'description'],
  pantry_items: ['name', 'quantity', 'unit', 'category'],
  albums: ['title'],
  media: ['caption'],
  // The address, colour and members are not free text: a NUL there refuses the backup.
  ics_subscriptions: ['name'],
}

/** Storage-class check against the column's declared type. `onStrip` is told about each NUL-stripped value. */
export function checkType(table: string, col: ColumnInfo, v: unknown, onStrip: () => void): string | number | null {
  if (v === null) return null
  if (col.type === 'INTEGER') {
    if (typeof v === 'number' && Number.isSafeInteger(v)) return v
    throw damaged(`${table}.${col.name} must be a whole number`)
  }
  if (col.type === 'TEXT') {
    if (typeof v !== 'string') throw damaged(`${table}.${col.name} must be text`)
    if (!v.includes('\u0000')) return v
    if (!FREE_TEXT_COLUMNS[table]?.includes(col.name)) throw damaged(`${table}.${col.name} contains a NUL character`)
    onStrip()
    return v.replaceAll('\u0000', '')
  }
  // No other declared types exist in the schema; refuse rather than guess.
  throw damaged(`${table}.${col.name} has an unsupported type`)
}

/** Rules the SQL CHECKs do not cover. */
export function checkSemantics(table: string, row: BackupRow): void {
  if (table === 'pantry_items') {
    if (has(row, 'expires_on') && row.expires_on !== null && !isDateKey(row.expires_on)) {
      throw damaged('a pantry item has an invalid expiry date')
    }
    // name_key is always recomputed from name (the file's value is ignored),
    // so a restored pantry follows this app's normaliser.
    if (typeof row.name !== 'string') throw damaged('a pantry item has no name')
    const key = pantryNameKey(row.name)
    if (key === '') throw damaged('a pantry item has an empty name')
    row.name_key = key
  }
  if (table === 'media') {
    // The file name is joined to the photos folder: only a bare, known name
    // whose extension matches the type ever gets that far. Every media row
    // has a file name (NOT NULL; a missing one is left to SQLite to reject).
    // A row without a type column gets the default, 'photo'; an unknown type
    // is left to the CHECK.
    const type = has(row, 'type') ? row.type : 'photo'
    if (has(row, 'file_name') && !isSafeMediaFileName(row.file_name, isMediaType(type) ? type : undefined)) {
      throw damaged('a photo has an invalid file name')
    }
    if (has(row, 'taken_at') && row.taken_at !== null && !isIsoUtc(row.taken_at)) {
      throw damaged('a photo has an invalid date')
    }
    if (typeof row.caption === 'string' && row.caption.length > MAX_CAPTION_CHARS) {
      throw damaged(`a photo caption is longer than ${MAX_CAPTION_CHARS} characters`)
    }
  }
  // A source link must meet the schema's rule (http:// or https://, at most
  // MAX_SOURCE_URL_CHARS), checked here so the message is clear. It is not
  // free text, so a NUL in it refuses the backup (checkType) rather than being
  // stripped. The stricter app rule (no spaces or credentials) is not applied:
  // every row the database accepted must back up and restore.
  if (table === 'recipes' && has(row, 'source_url') && row.source_url !== null) {
    if (typeof row.source_url === 'string' && row.source_url.length > MAX_SOURCE_URL_CHARS) {
      throw damaged(`a recipe source link is longer than ${MAX_SOURCE_URL_CHARS} characters`)
    }
    if (!isStorableSourceUrl(row.source_url)) throw damaged('a recipe has an invalid source link')
  }
  if (table === 'tasks') {
    // Schema v9. The SQL CHECKs only test the shape (a date GLOB admits
    // 2026-13-45); these give a clear message and refuse impossible values.
    for (const col of ['due_date', 'end_date'] as const) {
      if (has(row, col) && row[col] !== null && !isDateKey(row[col])) throw damaged(`a task has an invalid ${col === 'due_date' ? 'due date' : 'end date'}`)
    }
    if (has(row, 'due_time') && row.due_time !== null && parseHHmm(row.due_time) === null) throw damaged('a task has an invalid due time')
    if (has(row, 'time_block') && row.time_block !== null && !isTimeBlock(row.time_block)) throw damaged('a task has an unknown time of day')
    if (has(row, 'repeat_mode') && row.repeat_mode !== 'schedule' && row.repeat_mode !== 'completion') {
      throw damaged('a task has an unknown repeat mode')
    }
    if (has(row, 'schedule_from') && row.schedule_from !== null && !isIsoUtc(row.schedule_from)) throw damaged('a task has an invalid schedule start')
    // The SQL CHECKs refuse these too, with a message that names no task.
    if (has(row, 'repeat_mode') && row.repeat_mode === 'completion') {
      const n = has(row, 'repeat_every_days') ? row.repeat_every_days : null
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 365) {
        throw damaged('a task that repeats after it is done has no number of days between 1 and 365')
      }
    }
    if (has(row, 'repeat_every_days') && row.repeat_every_days !== null) {
      const n = row.repeat_every_days
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 365) throw damaged('a task repeats every number of days outside 1 to 365')
    }
    if (has(row, 'due_date') && has(row, 'end_date') && typeof row.due_date === 'string' && typeof row.end_date === 'string' && row.end_date < row.due_date) {
      throw damaged('a task ends before it starts')
    }
  }
  if (table === 'task_completions' && has(row, 'status') && row.status !== 'done' && row.status !== 'skipped') {
    throw damaged('a completion has an unknown status')
  }
  if (table === 'task_completions' && has(row, 'status') && row.status === 'skipped' && has(row, 'stars_earned') && row.stars_earned !== 0) {
    throw damaged('a skipped completion earned stars')
  }
  if (table === 'ics_subscriptions') {
    // The schema CHECKs these too; the checks here give a plain message. The
    // address is never put into a message.
    if (has(row, 'url') && !isStorableFeedUrl(row.url)) throw damaged('a calendar subscription has an invalid address')
    if (has(row, 'name') && (typeof row.name !== 'string' || row.name.length < 1 || row.name.length > 100)) {
      throw damaged('a calendar subscription has an invalid name')
    }
    if (has(row, 'color') && (typeof row.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(row.color))) {
      throw damaged('a calendar subscription has an invalid colour')
    }
    if (has(row, 'member_ids') && row.member_ids !== null) {
      let list: unknown
      try {
        list = JSON.parse(row.member_ids as string)
      } catch {
        list = null
      }
      if (!Array.isArray(list) || list.length > 100 || !list.every((x) => typeof x === 'string' && x.length > 0 && x.length <= 100)) {
        throw damaged('a calendar subscription has invalid members')
      }
    }
  }
  if (table === 'lists' && has(row, 'list_type') && !isListType(row.list_type)) {
    throw damaged('a list has an unknown type')
  }
  if (table === 'households' && has(row, 'timezone')) {
    try {
      assertTimeZone(row.timezone)
    } catch {
      throw damaged('the household timezone is not a valid timezone')
    }
  }
  if (table === 'events') {
    const r = row.reminder_minutes
    if (typeof r === 'number' && (r < 0 || r > MAX_REMINDER_MINUTES)) {
      throw damaged('an event has an out-of-range reminder')
    }
    if (has(row, 'exdates') && row.exdates !== null) {
      let list: unknown
      try {
        list = JSON.parse(row.exdates as string)
      } catch {
        throw damaged('an event has unreadable excluded dates')
      }
      if (!Array.isArray(list) || !list.every((x) => isWallClock(x))) {
        throw damaged('an event has invalid excluded dates')
      }
    }
  }
}

/**
 * A CloudKit record name (docs/specs/household-sync.md 8.1 step 3): ASCII
 * printable characters, 1 to 255 of them, not starting with '_'. Restore
 * accepts any string as an id, so a restored row can fail this; sync holds it
 * back instead of sending it.
 */
export function isValidRecordName(name: string): boolean {
  return name.length >= 1 && name.length <= 255 && !name.startsWith('_') && /^[\x20-\x7e]+$/.test(name)
}

export interface SyncRowCheck {
  /** The row id named by the record (`<table>:<row id>`); the row's id must equal it. */
  rowId: string
}

/**
 * Check one row against the live schema and the per-row rules, as a restore
 * does, and return the normalised copy (NUL stripped from free text, pantry
 * name_key recomputed). Throws BackupError, whose `detail` is a short reason
 * without row content.
 *
 * With `sync` (a row from another device, docs/specs/household-sync.md 8.6)
 * the row must also carry exactly the table's columns (a record holds the
 * whole row), its id must equal the record's row id and make a valid record
 * name, and a `file:` picture value (rewards and recipes image_url) must name
 * a safe file. Restore keeps accepting any string id and leaves picture
 * values to the readers, so an old backup still restores.
 */
export function validateRow(
  table: string,
  columns: ReadonlyMap<string, ColumnInfo>,
  input: unknown,
  opts: { sync?: SyncRowCheck; onStrip?: () => void } = {}
): BackupRow {
  if (!isPlainObject(input)) throw damaged(`a ${table} row is not an object`)
  const cols = Object.keys(input)
  for (const c of cols) {
    if (!columns.has(c)) throw damaged(`unknown column "${c.slice(0, 40)}" in ${table}`)
  }
  if (typeof input.id !== 'string') throw damaged(`a ${table} row has no id`)
  if (opts.sync) {
    for (const c of columns.keys()) if (!has(input, c)) throw damaged(`a ${table} row has no ${c.slice(0, 40)} column`)
    if (input.id !== opts.sync.rowId) throw damaged(`a ${table} row has another id than its record`)
    if (!isValidRecordName(`${table}:${input.id}`)) throw damaged(`a ${table} row has an id that is not a valid record name`)
  }
  const row: BackupRow = {}
  const onStrip = opts.onStrip ?? (() => undefined)
  for (const c of cols) row[c] = checkType(table, columns.get(c)!, input[c], onStrip)
  checkSemantics(table, row)
  if (opts.sync && (table === 'rewards' || table === 'recipes') && typeof row.image_url === 'string') {
    const v = row.image_url.trim()
    if (v.startsWith(FILE_PREFIX) && !isSafeRewardImageName(v.slice(FILE_PREFIX.length))) {
      throw damaged(`a ${table === 'rewards' ? 'reward' : 'recipe'} picture has an invalid file name`)
    }
  }
  return row
}
