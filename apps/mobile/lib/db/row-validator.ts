/**
 * The per-row checks of a restored backup, shared with household sync.
 *
 * validateBackup (./backup.ts) runs them on every row of a backup file, and
 * the sync engine (lib/sync/apply.ts) runs them on every row another device
 * sends (docs/specs/household-sync.md 8.6): column types against the live
 * schema, NUL stripping in free text, and the rules SQL cannot express
 * (timezone, exdates, reminder range, pantry keys and dates, list types, media
 * file names and dates, recipe source links, task scheduling, calendar
 * subscription addresses, meal dishes and members, repeating meals, task
 * pictures, list colours, list sections). The
 * whole-backup rules (row limits, one shape per table, the join-row back-fill)
 * stay in validateBackup. Pure: no SecureStore, no React Native, so the sync
 * engine and its node tests can import it.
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

/** The longest tasks.icon, in code points (the v13 CHECK; the longest emoji sequences have about ten). */
export const MAX_ICON_CODE_POINTS = 32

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
  // The dishes, members and skipped days are JSON, not free text: a raw NUL there refuses the row.
  meal_series: ['title'],
}

// ---------------------------------------------------------------------------
// Meals and repeating meals (schema v11; docs/specs/meal-planner-depth.md 5.6, 6.4)
// ---------------------------------------------------------------------------

/** At most 8 dishes per meal or series: the first (title, recipe_id) and 7 in extra_dishes. */
export const MAX_EXTRA_DISHES = 7
/** A dish title in extra_dishes: trimmed, 1 to this many characters, no control characters. */
export const MAX_DISH_TITLE_CHARS = 200
/** A dish id, first_dish_id, a recipe_id inside a dish, a member id and split_from: 1 to this many characters. */
export const MAX_MEAL_ID_CHARS = 100
/** Entries in member_ids. */
export const MAX_MEAL_MEMBERS = 100
/** Entries in meal_series.skip_dates. */
export const MAX_SKIP_DATES = 400
/** The longest weekly interval of a repeating meal. */
export const MAX_MEAL_REPEAT_WEEKS = 4

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const

const isMealId = (v: unknown): v is string => typeof v === 'string' && v.length >= 1 && v.length <= MAX_MEAL_ID_CHARS

/**
 * A day of a repeating meal: a real 'YYYY-MM-DD' key from the year 1000 on. Earlier years are refused because
 * Date.UTC reads years 0 to 99 as 1900 to 1999, which would put the weekday check on the wrong day.
 */
const isMealDay = (v: unknown): v is string => isDateKey(v) && v >= '1000-01-01'

/** The parsed JSON text of a column, or undefined when it is not text or not JSON. */
function parseJsonColumn(v: unknown): unknown {
  if (typeof v !== 'string') return undefined
  try {
    return JSON.parse(v)
  } catch {
    return undefined
  }
}

/**
 * The repeat rule subset of a meal series (5.3): 'RRULE:FREQ=DAILY', or
 * 'RRULE:FREQ=WEEKLY' with BYDAY (which holds the start date's weekday),
 * INTERVAL 1 to 4 (left out for 1) and WKST=SU above interval 1. The parts are
 * read as a set, so their order does not matter. No COUNT and no UNTIL: the
 * series ends at end_date. Returns the reason the rule is refused, or null.
 */
export function mealRepeatProblem(rule: unknown, startDate: unknown): string | null {
  if (typeof rule !== 'string' || !rule.startsWith('RRULE:') || rule.length > 200) return 'has an unreadable repeat rule'
  const parts = new Map<string, string>()
  for (const part of rule.slice('RRULE:'.length).split(';')) {
    const eq = part.indexOf('=')
    if (eq <= 0) return 'has an unreadable repeat rule'
    const key = part.slice(0, eq)
    if (parts.has(key)) return 'has a repeat rule with a part given twice'
    parts.set(key, part.slice(eq + 1))
  }
  const freq = parts.get('FREQ')
  for (const key of parts.keys()) {
    const allowed = freq === 'DAILY' ? ['FREQ'] : ['FREQ', 'INTERVAL', 'BYDAY', 'WKST']
    if (!allowed.includes(key)) return 'repeats in a way this app does not support'
  }
  if (freq === 'DAILY') return null
  if (freq !== 'WEEKLY') return 'repeats in a way this app does not support'
  const intervalText = parts.get('INTERVAL') ?? '1'
  if (!/^[1-9]$/.test(intervalText) || Number(intervalText) > MAX_MEAL_REPEAT_WEEKS) {
    return `repeats at an interval other than 1 to ${MAX_MEAL_REPEAT_WEEKS} weeks`
  }
  const wkst = parts.get('WKST')
  if (wkst !== undefined && wkst !== 'SU') return 'has a week that does not start on Sunday'
  if (Number(intervalText) > 1 && wkst === undefined) return 'repeats every few weeks without a week start'
  const byDay = parts.get('BYDAY')
  if (byDay === undefined) return 'repeats weekly without weekdays'
  const days = byDay.split(',')
  if (!days.every((d) => (WEEKDAYS as readonly string[]).includes(d)) || new Set(days).size !== days.length) {
    return 'repeats on invalid weekdays'
  }
  if (isMealDay(startDate)) {
    const [y, m, d] = startDate.split('-').map(Number)
    if (!days.includes(WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()])) return 'does not repeat on the weekday of its first day'
  }
  return null
}

/** The v11 meal content checks shared by meals and meal_series. `what` names the row in messages. */
function checkMealContent(row: BackupRow, what: 'meal' | 'repeating meal'): void {
  if (has(row, 'first_dish_id') && row.first_dish_id !== null && !isMealId(row.first_dish_id)) {
    throw damaged(`a ${what} has an invalid first dish id`)
  }
  if (has(row, 'extra_dishes')) {
    const dishes = parseJsonColumn(row.extra_dishes)
    if (!Array.isArray(dishes)) throw damaged(`a ${what} has unreadable dishes`)
    if (dishes.length > MAX_EXTRA_DISHES) throw damaged(`a ${what} has more than ${MAX_EXTRA_DISHES + 1} dishes`)
    // Dish ids are unique within the meal, the first dish's id included.
    const firstId = has(row, 'first_dish_id') && row.first_dish_id !== null ? row.first_dish_id : row.id
    const ids = new Set<unknown>([firstId])
    for (const dish of dishes) {
      if (!isPlainObject(dish) || Object.keys(dish).sort().join(',') !== 'id,recipe_id,title') {
        throw damaged(`a ${what} has an invalid dish`)
      }
      if (!isMealId(dish.id)) throw damaged(`a ${what} has a dish with an invalid id`)
      if (ids.has(dish.id)) throw damaged(`a ${what} has two dishes with the same id`)
      ids.add(dish.id)
      const title = dish.title
      if (
        typeof title !== 'string' ||
        title.length < 1 ||
        title.length > MAX_DISH_TITLE_CHARS ||
        title.trim() !== title ||
        CONTROL_CHARS.test(title)
      ) {
        throw damaged(`a ${what} has a dish with an invalid name`)
      }
      if (dish.recipe_id !== null && !isMealId(dish.recipe_id)) throw damaged(`a ${what} has a dish with an invalid recipe link`)
    }
  }
  if (has(row, 'member_ids')) {
    const members = parseJsonColumn(row.member_ids)
    if (!Array.isArray(members) || members.length > MAX_MEAL_MEMBERS || !members.every(isMealId)) {
      throw damaged(`a ${what} has invalid members`)
    }
  }
}

/** The v11 checks of a meal_series row (5.3, 5.6, 6.4). */
function checkMealSeries(row: BackupRow): void {
  checkMealContent(row, 'repeating meal')
  for (const col of ['start_date', 'end_date'] as const) {
    if (has(row, col) && row[col] !== null && !isMealDay(row[col])) {
      throw damaged(`a repeating meal has an invalid ${col === 'start_date' ? 'first' : 'last'} day`)
    }
  }
  if (typeof row.start_date === 'string' && typeof row.end_date === 'string' && row.end_date < row.start_date) {
    throw damaged('a repeating meal ends before it starts')
  }
  if (has(row, 'recurrence')) {
    const problem = mealRepeatProblem(row.recurrence, row.start_date)
    if (problem) throw damaged(`a repeating meal ${problem}`)
  }
  if (has(row, 'skip_dates')) {
    const days = parseJsonColumn(row.skip_dates)
    if (!Array.isArray(days) || days.length > MAX_SKIP_DATES) throw damaged('a repeating meal has invalid skipped days')
    // Sorted and unique: each day after the one before it.
    for (let i = 0; i < days.length; i++) {
      if (!isMealDay(days[i]) || (i > 0 && !(days[i] > days[i - 1]))) throw damaged('a repeating meal has invalid skipped days')
    }
  }
  if (has(row, 'split_from') && row.split_from !== null) {
    if (!isMealId(row.split_from)) throw damaged('a repeating meal has an invalid lineage')
    if (row.split_from === row.id) throw damaged('a repeating meal is split from itself')
  }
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
    // Schema v13. Not whether it is one emoji: another device may know newer ones, and its row must still apply
    // (lib/task-picture.ts decides what the screens draw).
    if (has(row, 'icon') && row.icon !== null) {
      const icon = row.icon
      if (typeof icon !== 'string' || icon === '' || [...icon].length > MAX_ICON_CODE_POINTS || CONTROL_CHARS.test(icon)) {
        throw damaged('a task has an invalid picture')
      }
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
  // Schema v11. Only the new columns: meals.title keeps having no length check, so no older backup is refused.
  if (table === 'meals') checkMealContent(row, 'meal')
  if (table === 'meal_series') checkMealSeries(row)
  if (table === 'lists' && has(row, 'list_type') && !isListType(row.list_type)) {
    throw damaged('a list has an unknown type')
  }
  // Schema v13.
  if (table === 'lists' && has(row, 'color') && row.color !== null && (typeof row.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(row.color))) {
    throw damaged('a list has an invalid colour')
  }
  if (table === 'events' && has(row, 'countdown') && row.countdown !== 0 && row.countdown !== 1) {
    throw damaged('an event has an invalid countdown')
  }
  // Schema v14. A section_id that names no section is fine: the item is shown without one.
  if (table === 'list_items' && has(row, 'is_section') && row.is_section !== 0 && row.is_section !== 1) {
    throw damaged('a list item has an invalid section mark')
  }
  if (table === 'households' && has(row, 'timezone')) {
    try {
      assertTimeZone(row.timezone)
    } catch {
      throw damaged('the household timezone is not a valid timezone')
    }
  }
  if (table === 'events') {
    // A time that names no real day and a repeat rule that cannot be used are not refused, here and for tasks: the
    // readers cope with them (docs/specs/household-sync.md 8.6), and a refusal would cost the whole backup.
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
