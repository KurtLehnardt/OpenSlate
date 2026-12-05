/**
 * Row mappers between SQLite storage and the shapes the app already uses.
 *
 * Decoded rows are assignable to `Tables<'x'>` from @skylite/shared, so hooks
 * keep their return types when they move off Supabase. Columns that exist only
 * in the old Postgres schema (PIN hash, location, user_id, Google ids, ...)
 * are filled with null; local-only columns (sort_order, exdates, ...) are
 * added on top.
 *
 * Booleans are stored as INTEGER 0/1 and JSON as TEXT.
 */
import type { Json, Tables } from '@skylite/shared'
import type { SqlValue } from './driver'

// ---------------------------------------------------------------------------
// Primitive codecs
// ---------------------------------------------------------------------------

export function toBool(v: unknown): boolean {
  return v === 1 || v === true || v === '1'
}

export function fromBool(v: boolean | null | undefined): 0 | 1 {
  return v ? 1 : 0
}

/** Parse a JSON TEXT column; malformed or NULL input yields `fallback`. */
export function parseJson<T>(v: unknown, fallback: T): T {
  if (typeof v !== 'string') return fallback
  try {
    return JSON.parse(v) as T
  } catch {
    return fallback
  }
}

/**
 * Encode a value for a JSON TEXT column. null/undefined become SQL NULL, never
 * the text 'null' (which the json_type CHECKs reject anyway); a NOT NULL JSON
 * column such as events.exdates then fails loudly instead of storing 'null'.
 */
export function toJson(v: unknown): string | null {
  return v == null ? null : JSON.stringify(v)
}

// ---------------------------------------------------------------------------
// App-facing row types
// ---------------------------------------------------------------------------

export type HouseholdRecord = Tables<'households'>
export type MemberRecord = Tables<'members'> & { sort_order: number }
export type EventRecord = Tables<'events'> & { exdates: string[]; original_start: string | null }
export type TaskRecord = Tables<'tasks'>
export type TaskCompletionRecord = Tables<'task_completions'> & { created_at: string; updated_at: string }
export type ListRecord = Tables<'lists'>
export type ListItemRecord = Tables<'list_items'> & { updated_at: string }
export type RecipeRecord = Tables<'recipes'>
export type MealRecord = Tables<'meals'>
export type RewardRecord = Tables<'rewards'>
export type RewardRedemptionRecord = Tables<'reward_redemptions'>
export type NotificationPrefsRecord = Omit<Tables<'notification_preferences'>, 'member_id'>

export interface RecordByTable {
  households: HouseholdRecord
  members: MemberRecord
  events: EventRecord
  tasks: TaskRecord
  task_completions: TaskCompletionRecord
  lists: ListRecord
  list_items: ListItemRecord
  recipes: RecipeRecord
  meals: MealRecord
  rewards: RewardRecord
  reward_redemptions: RewardRedemptionRecord
  notification_prefs: NotificationPrefsRecord
}

export type LocalTable = keyof RecordByTable

// ---------------------------------------------------------------------------
// Per-table schema facts (must match migrations.ts)
// ---------------------------------------------------------------------------

interface TableSpec {
  /** Every stored column, in schema order. */
  columns: readonly string[]
  bools?: readonly string[]
  /** JSON columns and the value to use when the stored text is unreadable. */
  json?: Readonly<Record<string, Json>>
  /** Postgres-only fields the app type still declares; decoded as null. */
  absent?: readonly string[]
}

const TS = ['created_at', 'updated_at'] as const

export const TABLES: Readonly<Record<LocalTable, TableSpec>> = {
  // The parental PIN hash and salt are deliberately not stored in SQLite:
  // they live in SecureStore (lib/pin.ts, a later task), so the
  // parental_lock_pin_* fields always decode as null here.
  households: {
    columns: ['id', 'name', 'timezone', 'sleep_start', 'sleep_end', 'settings', ...TS],
    json: { settings: {} },
    absent: ['location_zip', 'location_name', 'parental_lock_pin_hash', 'parental_lock_pin_salt'],
  },
  members: {
    columns: ['id', 'household_id', 'name', 'role', 'color', 'avatar_url', 'sort_order', 'deleted_at', ...TS],
    absent: ['user_id', 'email'],
  },
  events: {
    columns: [
      'id', 'household_id', 'member_id', 'title', 'description', 'start_time', 'end_time', 'all_day',
      'location', 'color_override', 'reminder_minutes', 'recurrence_rule', 'recurrence_parent_id',
      'exdates', 'original_start', ...TS,
    ],
    bools: ['all_day'],
    json: { exdates: [] },
    absent: ['google_event_id', 'synced_calendar_id'],
  },
  tasks: {
    columns: [
      'id', 'household_id', 'assigned_member_id', 'title', 'description', 'category', 'recurrence',
      'star_value', ...TS,
    ],
  },
  task_completions: {
    columns: ['id', 'task_id', 'member_id', 'completed_at', 'stars_earned', ...TS],
  },
  lists: {
    columns: ['id', 'household_id', 'name', 'is_default', 'sort_order', ...TS],
    bools: ['is_default'],
  },
  list_items: {
    columns: ['id', 'list_id', 'text', 'checked', 'sort_order', ...TS],
    bools: ['checked'],
  },
  recipes: {
    columns: [
      'id', 'household_id', 'title', 'description', 'ingredients', 'instructions', 'image_url', 'source',
      'tags', ...TS,
    ],
    json: { ingredients: [], instructions: [], tags: [] },
  },
  meals: {
    columns: ['id', 'household_id', 'date', 'meal_type', 'title', 'recipe_id', ...TS],
  },
  rewards: {
    columns: ['id', 'household_id', 'title', 'description', 'star_cost', 'image_url', 'is_active', ...TS],
    bools: ['is_active'],
  },
  reward_redemptions: {
    columns: ['id', 'reward_id', 'member_id', 'stars_spent', 'status', 'approved_by', ...TS],
  },
  notification_prefs: {
    columns: [
      'id', 'event_reminders', 'event_reminder_minutes', 'task_digest', 'task_digest_time',
      'quiet_hours_start', 'quiet_hours_end', ...TS,
    ],
    bools: ['event_reminders', 'task_digest'],
  },
}

// ---------------------------------------------------------------------------
// Decode / encode
// ---------------------------------------------------------------------------

/** SQLite row -> app record. Unknown columns (e.g. households.singleton) are dropped. */
export function decodeRow<K extends LocalTable>(table: K, raw: Record<string, unknown>): RecordByTable[K] {
  const spec = TABLES[table]
  const out: Record<string, unknown> = {}
  for (const col of spec.columns) {
    if (col in raw) out[col] = raw[col]
  }
  for (const col of spec.bools ?? []) {
    if (col in out) out[col] = toBool(out[col])
  }
  for (const [col, fallback] of Object.entries(spec.json ?? {})) {
    if (col in out) out[col] = parseJson(out[col], fallback)
  }
  for (const col of spec.absent ?? []) out[col] = null
  return out as RecordByTable[K]
}

export function decodeRows<K extends LocalTable>(table: K, raws: readonly Record<string, unknown>[]): RecordByTable[K][] {
  return raws.map((r) => decodeRow(table, r))
}

/**
 * App record (full or partial) -> SQLite column values. Keeps only columns
 * that exist locally, so Postgres-only fields are silently dropped; undefined
 * values are skipped (use null to clear a column).
 */
export function encodeRow<K extends LocalTable>(
  table: K,
  rec: Partial<RecordByTable[K]>
): Record<string, SqlValue> {
  const spec = TABLES[table]
  const src = rec as Record<string, unknown>
  const bools = new Set(spec.bools ?? [])
  const json = spec.json ?? {}
  const out: Record<string, SqlValue> = {}
  for (const col of spec.columns) {
    const v = src[col]
    if (v === undefined) continue
    if (bools.has(col)) out[col] = v === null ? null : fromBool(v as boolean)
    else if (col in json) out[col] = toJson(v)
    else out[col] = v as SqlValue
  }
  return out
}
