/**
 * Forward-only schema migrations for openslate.db.
 *
 * The schema version is `PRAGMA user_version`. Each step runs in its own
 * transaction together with the version bump, so a failing step leaves the
 * database exactly at the previous version. Never edit a shipped step; append
 * a new one.
 *
 * Conventions (v1):
 *   - ids: TEXT uuid v4 (generated in JS by lib/utils generateId)
 *   - timestamps: ISO-8601 UTC TEXT with millis and Z, e.g. 2026-12-05T17:04:11.123Z
 *   - event start_time/end_time/original_start: naive wall clock 'YYYY-MM-DDTHH:mm:ss'
 *     in the household timezone (no offset, no Z)
 *   - meals.date: 'YYYY-MM-DD'
 *   - booleans: INTEGER 0/1; JSON: TEXT (validated with json_valid)
 *
 * ---------------------------------------------------------------------------
 * Sync readiness (CloudKit, not built yet)
 * ---------------------------------------------------------------------------
 * Every syncable table carries created_at + updated_at. A single AFTER UPDATE
 * trigger per table (a) bumps updated_at to now when the statement did not
 * change it, and (b) appends to change_log. AFTER INSERT / AFTER DELETE
 * triggers append 'I' / 'D'. FK cascades fire the child tables' DELETE
 * triggers, so cascaded rows are logged too. `kv`, `change_log` and the
 * device-local `notification_prefs` row are not logged.
 *
 * The touch and the log share one trigger on purpose: with
 * PRAGMA recursive_triggers off (SQLite's default) a trigger cannot re-fire
 * itself, so the touch UPDATE neither loops nor writes a second 'U' row.
 *
 * A future sync engine works like this:
 *   1. Read a batch:  SELECT seq, table_name, row_id, op FROM change_log
 *                     WHERE seq <= :high ORDER BY seq
 *      Collapse by (table_name, row_id) keeping the last op. For 'I'/'U' read
 *      the current row from table_name (it may since have been deleted -- the
 *      later 'D' wins); for 'D' send a CloudKit delete for that record name.
 *   2. Push to CloudKit (record name = row id, record type = table name).
 *   3. Ack:           DELETE FROM change_log WHERE seq <= :high
 *      Rows appended while pushing have seq > :high and survive the ack.
 *   Applying *remote* changes must not echo them back: do the writes, then
 *   delete the change_log rows they produced (all inside one tx), and carry
 *   the server's updated_at explicitly so the touch trigger leaves it alone.
 *   kv 'device_id' identifies this device to the sync engine.
 */
import type { Driver } from './driver'

export interface Migration {
  v: number
  sql: string
}

const NOW = `strftime('%Y-%m-%dT%H:%M:%fZ','now')`

/** Tables whose changes are recorded in change_log. */
export const SYNCED_TABLES = [
  'households',
  'members',
  'events',
  'tasks',
  'task_completions',
  'lists',
  'list_items',
  'recipes',
  'meals',
  'rewards',
  'reward_redemptions',
] as const

export type SyncedTable = (typeof SYNCED_TABLES)[number]

const timestamps = `
  created_at TEXT NOT NULL DEFAULT (${NOW}),
  updated_at TEXT NOT NULL DEFAULT (${NOW})`

const bool = (col: string, dflt: 0 | 1) =>
  `${col} INTEGER NOT NULL DEFAULT ${dflt} CHECK (${col} IN (0, 1))`

function touchTrigger(table: string, log: boolean): string {
  return `
CREATE TRIGGER ${table}_au AFTER UPDATE ON ${table} FOR EACH ROW BEGIN
  UPDATE ${table} SET updated_at = ${NOW}
    WHERE id = NEW.id AND NEW.updated_at IS OLD.updated_at;${
      log
        ? `
  INSERT INTO change_log (table_name, row_id, op) VALUES ('${table}', NEW.id, 'U');`
        : ''
    }
END;`
}

function logTriggers(table: string): string {
  return `
CREATE TRIGGER ${table}_ai AFTER INSERT ON ${table} FOR EACH ROW BEGIN
  INSERT INTO change_log (table_name, row_id, op) VALUES ('${table}', NEW.id, 'I');
END;
CREATE TRIGGER ${table}_ad AFTER DELETE ON ${table} FOR EACH ROW BEGIN
  INSERT INTO change_log (table_name, row_id, op) VALUES ('${table}', OLD.id, 'D');
END;${touchTrigger(table, true)}`
}

// A v4 uuid built from SQLite's CSPRNG-seeded randomblob(), used once to seed
// kv.device_id so the id exists the moment the schema does.
const SQL_UUID_V4 = `lower(
  hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' ||
  substr(hex(randomblob(2)), 2) || '-' ||
  substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' ||
  hex(randomblob(6))
)`

const V1 = `
CREATE TABLE kv (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE change_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  table_name TEXT NOT NULL,
  row_id TEXT NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('I', 'U', 'D')),
  at TEXT NOT NULL DEFAULT (${NOW})
);

CREATE TABLE households (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'America/Denver',
  sleep_start TEXT,
  sleep_end TEXT,
  settings TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(settings)),${timestamps},
  singleton INTEGER NOT NULL DEFAULT 1 UNIQUE CHECK (singleton = 1)
);

CREATE TABLE members (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member', 'child')),
  color TEXT NOT NULL,
  avatar_url TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT,${timestamps}
);
CREATE INDEX members_household ON members (household_id, sort_order);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT,
  start_time TEXT NOT NULL,
  end_time TEXT,
  ${bool('all_day', 0)},
  location TEXT,
  color_override TEXT,
  reminder_minutes INTEGER,
  recurrence_rule TEXT,
  recurrence_parent_id TEXT REFERENCES events(id) ON DELETE CASCADE,
  exdates TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(exdates)),
  original_start TEXT,${timestamps}
);
CREATE INDEX events_household_start ON events (household_id, start_time);
CREATE INDEX events_recurring ON events (household_id) WHERE recurrence_rule IS NOT NULL;
CREATE INDEX events_parent ON events (recurrence_parent_id) WHERE recurrence_parent_id IS NOT NULL;
CREATE INDEX events_member ON events (member_id) WHERE member_id IS NOT NULL;

CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  assigned_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT,
  category TEXT,
  recurrence TEXT,
  star_value INTEGER NOT NULL DEFAULT 1 CHECK (star_value BETWEEN 0 AND 100),${timestamps}
);
CREATE INDEX tasks_household ON tasks (household_id, created_at);
CREATE INDEX tasks_assignee ON tasks (assigned_member_id) WHERE assigned_member_id IS NOT NULL;

CREATE TABLE task_completions (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  completed_at TEXT NOT NULL DEFAULT (${NOW}),
  stars_earned INTEGER NOT NULL DEFAULT 0 CHECK (stars_earned >= 0),${timestamps}
);
CREATE INDEX task_completions_task ON task_completions (task_id);
CREATE INDEX task_completions_member ON task_completions (member_id);

CREATE TABLE lists (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  ${bool('is_default', 0)},
  sort_order INTEGER NOT NULL DEFAULT 0,${timestamps}
);
CREATE INDEX lists_household ON lists (household_id, sort_order);

CREATE TABLE list_items (
  id TEXT PRIMARY KEY,
  list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  ${bool('checked', 0)},
  sort_order INTEGER NOT NULL DEFAULT 0,${timestamps}
);
CREATE INDEX list_items_list ON list_items (list_id, sort_order);

CREATE TABLE recipes (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  ingredients TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(ingredients)),
  instructions TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(instructions)),
  image_url TEXT,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'ai_generated', 'imported')),
  tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags)),${timestamps}
);
CREATE INDEX recipes_household ON recipes (household_id, title);

CREATE TABLE meals (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  meal_type TEXT NOT NULL CHECK (meal_type IN ('breakfast', 'lunch', 'dinner', 'snack')),
  title TEXT NOT NULL,
  recipe_id TEXT REFERENCES recipes(id) ON DELETE SET NULL,${timestamps},
  UNIQUE (household_id, date, meal_type)
);
CREATE INDEX meals_recipe ON meals (recipe_id) WHERE recipe_id IS NOT NULL;

CREATE TABLE rewards (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  star_cost INTEGER NOT NULL CHECK (star_cost > 0),
  image_url TEXT,
  ${bool('is_active', 1)},${timestamps}
);
CREATE INDEX rewards_household ON rewards (household_id);

CREATE TABLE reward_redemptions (
  id TEXT PRIMARY KEY,
  reward_id TEXT NOT NULL REFERENCES rewards(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  stars_spent INTEGER NOT NULL CHECK (stars_spent >= 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  approved_by TEXT REFERENCES members(id) ON DELETE SET NULL,${timestamps}
);
CREATE INDEX reward_redemptions_reward ON reward_redemptions (reward_id);
CREATE INDEX reward_redemptions_member ON reward_redemptions (member_id, status);
CREATE INDEX reward_redemptions_approver ON reward_redemptions (approved_by) WHERE approved_by IS NOT NULL;

-- Device-local: one row, never synced.
CREATE TABLE notification_prefs (
  id TEXT PRIMARY KEY DEFAULT 'device' CHECK (id = 'device'),
  ${bool('event_reminders', 1)},
  event_reminder_minutes INTEGER NOT NULL DEFAULT 15 CHECK (event_reminder_minutes >= 0),
  ${bool('task_digest', 1)},
  task_digest_time TEXT NOT NULL DEFAULT '08:00',
  quiet_hours_start TEXT,
  quiet_hours_end TEXT,${timestamps}
);
${SYNCED_TABLES.map(logTriggers).join('\n')}
${touchTrigger('notification_prefs', false)}

INSERT INTO kv (key, value) VALUES ('device_id', ${SQL_UUID_V4});
`

/** Ordered, append-only. */
export const MIGRATIONS: readonly Migration[] = [{ v: 1, sql: V1 }]

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].v

/**
 * Bring the database up to the newest version. Idempotent: an up-to-date
 * database costs one PRAGMA read. Returns the resulting user_version.
 */
export async function runMigrations(
  d: Driver,
  migrations: readonly Migration[] = MIGRATIONS
): Promise<number> {
  const row = await d.get<{ user_version: number }>('PRAGMA user_version')
  let current = row?.user_version ?? 0

  for (const step of migrations) {
    if (step.v <= current) continue
    if (step.v !== current + 1) {
      throw new Error(`Migration gap: database at v${current}, next step is v${step.v}`)
    }
    await d.tx(async (t) => {
      await t.exec(step.sql)
      // Integer literal, not user input: PRAGMA does not take bound params.
      await t.exec(`PRAGMA user_version = ${Math.trunc(step.v)}`)
    })
    current = step.v
  }
  return current
}
