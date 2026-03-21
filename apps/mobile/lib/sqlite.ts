import * as SQLite from 'expo-sqlite'

const SCHEMA_VERSION = 1

let db: SQLite.SQLiteDatabase | null = null

export async function getDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (db) return db
  db = await SQLite.openDatabaseAsync('skylite.db')
  await runMigrations(db)
  return db
}

async function runMigrations(database: SQLite.SQLiteDatabase) {
  // Create schema version table
  await database.execAsync(`
    CREATE TABLE IF NOT EXISTS schema_version (
      version INTEGER PRIMARY KEY
    );
  `)

  // Check current version
  const result = await database.getFirstAsync<{ version: number }>(
    'SELECT MAX(version) as version FROM schema_version'
  )
  const currentVersion = result?.version || 0

  if (currentVersion < 1) {
    await migrateV1(database)
  }

  // Add future migrations here:
  // if (currentVersion < 2) { await migrateV2(database) }
}

async function migrateV1(database: SQLite.SQLiteDatabase) {
  await database.execAsync(`
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      household_id TEXT NOT NULL,
      member_id TEXT,
      title TEXT NOT NULL,
      description TEXT,
      start_time TEXT NOT NULL,
      end_time TEXT,
      all_day INTEGER DEFAULT 0,
      location TEXT,
      color_override TEXT,
      recurrence_rule TEXT,
      recurrence_parent_id TEXT,
      reminder_minutes INTEGER,
      google_event_id TEXT,
      synced_calendar_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      household_id TEXT NOT NULL,
      assigned_member_id TEXT,
      title TEXT NOT NULL,
      description TEXT,
      category TEXT,
      recurrence TEXT,
      star_value INTEGER DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lists (
      id TEXT PRIMARY KEY,
      household_id TEXT NOT NULL,
      name TEXT NOT NULL,
      is_default INTEGER DEFAULT 0,
      sort_order INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS list_items (
      id TEXT PRIMARY KEY,
      list_id TEXT NOT NULL,
      text TEXT NOT NULL,
      checked INTEGER DEFAULT 0,
      sort_order INTEGER DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS offline_queue (
      id TEXT PRIMARY KEY,
      table_name TEXT NOT NULL,
      operation TEXT NOT NULL CHECK (operation IN ('insert', 'update', 'delete')),
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'synced', 'failed'))
    );

    CREATE INDEX IF NOT EXISTS idx_events_household ON events(household_id);
    CREATE INDEX IF NOT EXISTS idx_events_start_time ON events(household_id, start_time);
    CREATE INDEX IF NOT EXISTS idx_tasks_household ON tasks(household_id);
    CREATE INDEX IF NOT EXISTS idx_lists_household ON lists(household_id);
    CREATE INDEX IF NOT EXISTS idx_list_items_list ON list_items(list_id);
    CREATE INDEX IF NOT EXISTS idx_offline_queue_status ON offline_queue(status);

    INSERT OR IGNORE INTO schema_version (version) VALUES (1);
  `)
}

/**
 * Write events to local SQLite cache
 */
interface CachedEvent {
  id: string
  household_id: string
  member_id?: string | null
  title: string
  description?: string | null
  start_time: string
  end_time?: string | null
  all_day?: boolean
  location?: string | null
  color_override?: string | null
  recurrence_rule?: string | null
  recurrence_parent_id?: string | null
  reminder_minutes?: number | null
  google_event_id?: string | null
  synced_calendar_id?: string | null
  created_at: string
  updated_at: string
}

export async function cacheEvents(events: CachedEvent[]) {
  const db = await getDatabase()
  for (const event of events) {
    await db.runAsync(
      `INSERT OR REPLACE INTO events
       (id, household_id, member_id, title, description, start_time, end_time, all_day, location, color_override, recurrence_rule, recurrence_parent_id, reminder_minutes, google_event_id, synced_calendar_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [event.id, event.household_id, event.member_id ?? null, event.title, event.description ?? null, event.start_time, event.end_time ?? null, event.all_day ? 1 : 0, event.location ?? null, event.color_override ?? null, event.recurrence_rule ?? null, event.recurrence_parent_id ?? null, event.reminder_minutes ?? null, event.google_event_id ?? null, event.synced_calendar_id ?? null, event.created_at, event.updated_at]
    )
  }
}

/**
 * Read events from local SQLite cache for a date range
 */
export async function getCachedEvents(householdId: string, startDate: string, endDate: string) {
  const db = await getDatabase()
  return db.getAllAsync<CachedEvent>(
    `SELECT * FROM events WHERE household_id = ? AND start_time >= ? AND start_time <= ? ORDER BY start_time`,
    [householdId, startDate, endDate]
  )
}
