/**
 * Row mappers between SQLite storage and the shapes the app already uses.
 *
 * Records are `Tables<'x'>` from @skylite/shared with the columns that exist
 * only in the old Postgres schema removed (see POSTGRES_ONLY below) and the
 * local-only columns (sort_order, exdates, ...) added on top. Removing them
 * from the types, rather than decoding them as null, means code cannot "set"
 * a field that is never stored: e.g. the parental PIN lives in SecureStore
 * (lib/pin.ts, see SECURE_KEYS in lib/db/kv.ts), never in households.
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

/**
 * Postgres-only columns, absent from openslate.db and from the record types.
 * encodeRow drops them if a caller passes one anyway (e.g. a cloud row).
 */
export const POSTGRES_ONLY = {
  households: ['location_zip', 'location_name', 'parental_lock_pin_hash', 'parental_lock_pin_salt'],
  members: ['user_id', 'email'],
  events: ['google_event_id', 'synced_calendar_id'],
} as const

type Local<K extends keyof typeof POSTGRES_ONLY, T> = Omit<T, (typeof POSTGRES_ONLY)[K][number]>

export type HouseholdRecord = Local<'households', Tables<'households'>>
export type MemberRecord = Local<'members', Tables<'members'>> & { sort_order: number }
/**
 * meal_id (v2): the meal this event mirrors on the calendar; deleted with it.
 * countdown (v13): the event is shown as a countdown (#248 builds the screens).
 */
export type EventRecord = Local<'events', Tables<'events'>> & {
  exdates: string[]
  original_start: string | null
  meal_id: string | null
  countdown: boolean
}
/** A routine's time-of-day block (v9). */
export type TimeBlock = 'morning' | 'afternoon' | 'evening'
/** How a repeating task counts (v9): by its schedule, or N days after the last completion. */
export type RepeatMode = 'schedule' | 'completion'
/**
 * The scheduling columns (schema v9, docs/specs/routines-and-chore-scheduling.md):
 * time_block (NULL for a chore, set for a routine), due_date and end_date
 * ('YYYY-MM-DD'), due_time ('HH:mm', household wall clock), repeat_mode and
 * repeat_every_days (required for 'completion').
 */
export interface TaskScheduleFields {
  time_block: TimeBlock | null
  due_date: string | null
  due_time: string | null
  end_date: string | null
  repeat_mode: RepeatMode
  repeat_every_days: number | null
}
export type TaskRecord = Tables<'tasks'> &
  TaskScheduleFields & {
    /**
     * UTC ISO instant the schedule started: set by the repo whenever the date,
     * repeat or type changes. Only 'done' rows at or after it count for a
     * one-off chore and for repeat after completion; NULL counts the whole
     * history (every task before v9, and a new one).
     */
    schedule_from: string | null
    /** The task's picture (v13): one emoji, or null for none. Draw it through taskPicture (lib/task-picture.ts). */
    icon: string | null
  }
/** A completion (v1) or, since v9, a skip for today (0 stars). */
export type CompletionStatus = 'done' | 'skipped'
/**
 * task_id is null once the task has been deleted: the completion (and the
 * stars_earned it snapshotted) is kept so balances do not change.
 * completed_by (v7): the member who marked it done (member_id earns the
 * stars); null for completions recorded before v7, or with nobody picked.
 * status (v9): 'done', or 'skipped' for skip for today (stars_earned 0).
 */
export type TaskCompletionRecord = Omit<Tables<'task_completions'>, 'task_id'> & {
  task_id: string | null
  created_at: string
  updated_at: string
  completed_by: string | null
  status: CompletionStatus
}
/** list_type (v3): 'shopping' (the default, and every pre-v3 list), 'todo' or 'other'. */
export type ListType = 'shopping' | 'todo' | 'other'
/** color (v13): '#rrggbb', or null for the default look (#249 builds the screens). */
export type ListRecord = Tables<'lists'> & { list_type: ListType; color: string | null }
/**
 * v14 (list sections, lib/list-sections.ts): is_section is true for a section
 * heading, which the item queries never return; section_id is the section an
 * item is in, null for none. It can name a section that is no longer there.
 */
export type ListItemRecord = Tables<'list_items'> & { updated_at: string; is_section: boolean; section_id: string | null }
/** source_url (v6): the http(s) page the recipe came from, or null (lib/recipe-source-url.ts validates it). */
export type RecipeRecord = Tables<'recipes'> & { source_url: string | null }
/** A dish after a meal's first one (v11): its id is unique within the meal; recipe_id is not a foreign key. */
export interface MealDish {
  id: string
  title: string
  recipe_id: string | null
}
/** A meal category key (meals.meal_type, meal_series.meal_type). */
export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack'
/**
 * title and recipe_id are the first dish. v11: extra_dishes are the dishes
 * after it, in order; first_dish_id is the first dish's id (null: the meal's
 * own id); member_ids is who the meal is for (empty: the whole family).
 */
export type MealRecord = Tables<'meals'> & {
  extra_dishes: MealDish[]
  first_dish_id: string | null
  member_ids: string[]
}
/**
 * A repeating meal (v11, meal_series): the content columns of a meal, plus
 * the repeat (an RRULE: line), its first day, its last day (inclusive, or
 * null), the days skipped, and split_from, the root of the lineage it was
 * split into (null on a root; docs/specs/meal-planner-depth.md 5.3).
 */
export interface MealSeriesRecord {
  id: string
  household_id: string
  meal_type: MealType
  title: string
  recipe_id: string | null
  first_dish_id: string | null
  extra_dishes: MealDish[]
  member_ids: string[]
  recurrence: string
  start_date: string
  end_date: string | null
  skip_dates: string[]
  split_from: string | null
  created_at: string
  updated_at: string
}
export type RewardRecord = Tables<'rewards'>
/**
 * reward_id is null once the reward has been deleted: the redemption (and the
 * stars_spent it snapshotted) is kept so balances do not change.
 */
export type RewardRedemptionRecord = Omit<Tables<'reward_redemptions'>, 'reward_id'> & { reward_id: string | null }
export type NotificationPrefsRecord = Omit<Tables<'notification_preferences'>, 'member_id'>

/**
 * A pantry item (v2, local-only: no Postgres table). name_key is
 * pantryNameKey(name) (lib/pantry-key.ts), unique per household; the backup
 * importer recomputes it; quantity is free text ("2", "1/2",
 * "a pinch"); expires_on is 'YYYY-MM-DD' or null.
 */
export interface PantryItemRecord {
  id: string
  household_id: string
  name: string
  name_key: string
  quantity: string | null
  unit: string | null
  category: string | null
  expires_on: string | null
  is_staple: boolean
  created_at: string
  updated_at: string
}

/** name_key is derived from name by the repository, never supplied. */
export type PantryItemCreate = Pick<PantryItemRecord, 'household_id' | 'name'> &
  Partial<Pick<PantryItemRecord, 'id' | 'quantity' | 'unit' | 'category' | 'expires_on' | 'is_staple'>>
export type PantryItemPatch = Partial<
  Pick<PantryItemRecord, 'name' | 'quantity' | 'unit' | 'category' | 'expires_on' | 'is_staple'>
>

/**
 * A photo album (v5, local columns; the web table has no sort_order or
 * cover). cover_media_id is the chosen cover, or null for "the first item".
 */
export interface AlbumRecord {
  id: string
  household_id: string
  title: string
  is_screensaver: boolean
  sort_order: number
  cover_media_id: string | null
  created_at: string
  updated_at: string
}

/**
 * A photo or video (v5). file_name is a bare name in <documents>/photos/
 * (lib/media.ts, lib/media-files.ts), never a path. album_id is null for an
 * item in no album. taken_at is ISO-8601 UTC or null when unknown.
 */
export interface MediaRecord {
  id: string
  household_id: string
  album_id: string | null
  type: 'photo' | 'video'
  file_name: string
  width: number | null
  height: number | null
  duration_seconds: number | null
  taken_at: string | null
  caption: string | null
  sort_order: number
  created_at: string
  updated_at: string
}

/**
 * A calendar subscription (v8): an iCal feed the household follows, read only.
 * member_ids is the JSON column decoded (empty means the whole family).
 * `url` may be a secret: show only its host (lib/external-calendar/ics/url.ts).
 * What the device learned by fetching (validators, last success, last error) is not
 * part of the row: it lives in the device-only ics_feed_cache table.
 */
export interface IcsSubscriptionRecord {
  id: string
  household_id: string
  url: string
  name: string
  color: string
  member_ids: string[]
  enabled: boolean
  created_at: string
  updated_at: string
}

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
  pantry_items: PantryItemRecord
  albums: AlbumRecord
  media: MediaRecord
  ics_subscriptions: IcsSubscriptionRecord
  meal_series: MealSeriesRecord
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
}

const TS = ['created_at', 'updated_at'] as const

export const TABLES: Readonly<Record<LocalTable, TableSpec>> = {
  // The parental PIN hash and salt are deliberately not stored in SQLite:
  // they live in SecureStore (lib/pin.ts, a later task).
  households: {
    columns: ['id', 'name', 'timezone', 'sleep_start', 'sleep_end', 'settings', ...TS],
    json: { settings: {} },
  },
  members: {
    columns: ['id', 'household_id', 'name', 'role', 'color', 'avatar_url', 'sort_order', 'deleted_at', ...TS],
  },
  events: {
    columns: [
      'id', 'household_id', 'member_id', 'title', 'description', 'start_time', 'end_time', 'all_day',
      'location', 'color_override', 'reminder_minutes', 'recurrence_rule', 'recurrence_parent_id',
      'exdates', 'original_start', ...TS, 'meal_id', 'countdown',
    ],
    bools: ['all_day', 'countdown'],
    json: { exdates: [] },
  },
  tasks: {
    columns: [
      'id', 'household_id', 'assigned_member_id', 'title', 'description', 'category', 'recurrence',
      'star_value', ...TS, 'time_block', 'due_date', 'due_time', 'end_date', 'repeat_mode', 'repeat_every_days', 'schedule_from',
      'icon',
    ],
  },
  task_completions: {
    columns: ['id', 'task_id', 'member_id', 'completed_at', 'stars_earned', ...TS, 'completed_by', 'status'],
  },
  lists: {
    columns: ['id', 'household_id', 'name', 'is_default', 'sort_order', ...TS, 'list_type', 'color'],
    bools: ['is_default'],
  },
  list_items: {
    columns: ['id', 'list_id', 'text', 'checked', 'sort_order', ...TS, 'is_section', 'section_id'],
    bools: ['checked', 'is_section'],
  },
  recipes: {
    columns: [
      'id', 'household_id', 'title', 'description', 'ingredients', 'instructions', 'image_url', 'source',
      'tags', ...TS, 'source_url',
    ],
    json: { ingredients: [], instructions: [], tags: [] },
  },
  meals: {
    columns: ['id', 'household_id', 'date', 'meal_type', 'title', 'recipe_id', ...TS, 'extra_dishes', 'first_dish_id', 'member_ids'],
    json: { extra_dishes: [], member_ids: [] },
  },
  rewards: {
    columns: ['id', 'household_id', 'title', 'description', 'star_cost', 'image_url', 'is_active', ...TS],
    bools: ['is_active'],
  },
  reward_redemptions: {
    columns: ['id', 'reward_id', 'member_id', 'stars_spent', 'status', 'approved_by', ...TS],
  },
  pantry_items: {
    columns: [
      'id', 'household_id', 'name', 'name_key', 'quantity', 'unit', 'category', 'expires_on', 'is_staple', ...TS,
    ],
    bools: ['is_staple'],
  },
  albums: {
    columns: ['id', 'household_id', 'title', 'is_screensaver', 'sort_order', 'cover_media_id', ...TS],
    bools: ['is_screensaver'],
  },
  media: {
    columns: [
      'id', 'household_id', 'album_id', 'type', 'file_name', 'width', 'height', 'duration_seconds', 'taken_at',
      'caption', 'sort_order', ...TS,
    ],
  },
  ics_subscriptions: {
    columns: [
      'id', 'household_id', 'url', 'name', 'color', 'member_ids', 'enabled', ...TS,
    ],
    bools: ['enabled'],
    json: { member_ids: [] },
  },
  meal_series: {
    columns: [
      'id', 'household_id', 'meal_type', 'title', 'recipe_id', 'first_dish_id', 'extra_dishes', 'member_ids',
      'recurrence', 'start_date', 'end_date', 'skip_dates', 'split_from', ...TS,
    ],
    json: { extra_dishes: [], member_ids: [], skip_dates: [] },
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
