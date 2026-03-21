import { getDatabase } from './sqlite'
import { supabase } from './supabase'

/** Whitelist of allowed columns per table to prevent SQL injection */
const ALLOWED_COLUMNS: Record<string, string[]> = {
  events: ['id', 'household_id', 'member_id', 'title', 'description', 'start_time', 'end_time', 'all_day', 'location', 'color_override', 'recurrence_rule', 'recurrence_parent_id', 'reminder_minutes', 'google_event_id', 'synced_calendar_id', 'created_at', 'updated_at'],
  tasks: ['id', 'household_id', 'assigned_member_id', 'title', 'description', 'category', 'recurrence', 'star_value', 'created_at', 'updated_at'],
  lists: ['id', 'household_id', 'name', 'is_default', 'sort_order', 'created_at', 'updated_at'],
  list_items: ['id', 'list_id', 'text', 'checked', 'sort_order', 'created_at'],
}

interface QueueEntry {
  id: string
  table_name: string
  operation: 'insert' | 'update' | 'delete'
  payload: string
  created_at: string
  status: 'pending' | 'synced' | 'failed'
}

interface QueueMutationArgs {
  table: string
  operation: 'insert' | 'update' | 'delete' | 'upsert'
  data: Record<string, unknown>
  match?: Record<string, unknown>
}

/**
 * Add a mutation to the offline queue.
 * This is the single source of truth for pending mutations.
 * TanStack Query reads from SQLite — it does NOT manage independent optimistic state.
 *
 * Supports two call signatures:
 *   queueMutation({ table, operation, data, match })   -- object form
 *   queueMutation(tableName, operation, payload)        -- positional form
 */
export async function queueMutation(
  tableOrArgs: string | QueueMutationArgs,
  operationArg?: 'insert' | 'update' | 'delete' | 'upsert',
  payloadArg?: Record<string, unknown>,
  matchArg?: Record<string, unknown>
): Promise<string> {
  let tableName: string
  let operation: string
  let payload: Record<string, unknown>

  if (typeof tableOrArgs === 'object') {
    tableName = tableOrArgs.table
    operation = tableOrArgs.operation
    payload = tableOrArgs.match
      ? { ...tableOrArgs.data, ...tableOrArgs.match }
      : tableOrArgs.data
  } else {
    tableName = tableOrArgs
    operation = operationArg!
    payload = matchArg ? { ...payloadArg, ...matchArg } : (payloadArg ?? {})
  }

  // Treat upsert as insert for local queue purposes
  const normalizedOp = operation === 'upsert' ? 'insert' : operation

  const db = await getDatabase()
  const id = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })

  await db.runAsync(
    `INSERT INTO offline_queue (id, table_name, operation, payload, status) VALUES (?, ?, ?, ?, 'pending')`,
    [id, tableName, normalizedOp, JSON.stringify(payload)]
  )

  // Also update local SQLite cache for immediate optimistic display
  if (normalizedOp === 'insert') {
    await applyToLocalCache(tableName, 'insert', payload)
  } else if (normalizedOp === 'update') {
    await applyToLocalCache(tableName, 'update', payload)
  } else if (normalizedOp === 'delete') {
    await applyToLocalCache(tableName, 'delete', payload)
  }

  return id
}

/**
 * Apply a mutation to the local SQLite cache for optimistic display
 */
async function applyToLocalCache(
  tableName: string,
  operation: string,
  payload: Record<string, unknown>
) {
  const db = await getDatabase()

  if (tableName === 'events') {
    if (operation === 'insert') {
      await db.runAsync(
        `INSERT OR REPLACE INTO events (id, household_id, member_id, title, description, start_time, end_time, all_day, location, color_override, recurrence_rule, reminder_minutes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [payload.id, payload.household_id, payload.member_id, payload.title, payload.description, payload.start_time, payload.end_time, payload.all_day ? 1 : 0, payload.location, payload.color_override, payload.recurrence_rule, payload.reminder_minutes, payload.created_at || new Date().toISOString(), payload.updated_at || new Date().toISOString()] as (string | number | null)[]
      )
    } else if (operation === 'update' && payload.id) {
      const allowedCols = ALLOWED_COLUMNS[tableName] || []
      const sets = Object.entries(payload)
        .filter(([key]) => key !== 'id' && allowedCols.includes(key))
        .map(([key]) => `${key} = ?`)
        .join(', ')
      const values = Object.entries(payload)
        .filter(([key]) => key !== 'id' && allowedCols.includes(key))
        .map(([, value]) => typeof value === 'boolean' ? (value ? 1 : 0) : value) as (string | number | null)[]

      if (sets) {
        await db.runAsync(
          `UPDATE events SET ${sets} WHERE id = ?`,
          [...values, payload.id as string | number | null] as (string | number | null)[]
        )
      }
    } else if (operation === 'delete' && payload.id) {
      await db.runAsync('DELETE FROM events WHERE id = ?', [payload.id as string])
    }
  }
  // Add similar handlers for tasks, lists, list_items as needed
}

/**
 * Flush all pending mutations to Supabase.
 * Called when network connectivity is restored.
 */
export async function flushOfflineQueue(): Promise<{ synced: number; failed: number }> {
  const db = await getDatabase()
  const pending = await db.getAllAsync<QueueEntry>(
    `SELECT * FROM offline_queue WHERE status = 'pending' ORDER BY created_at ASC`
  )

  let synced = 0
  let failed = 0

  for (const entry of pending) {
    try {
      const payload = JSON.parse(entry.payload) as Record<string, unknown>
      let syncError: { message: string } | null = null

      if (entry.operation === 'insert') {
        const result = await supabase.from(entry.table_name).insert(payload)
        syncError = result.error
      } else if (entry.operation === 'update') {
        const { id, ...updates } = payload
        const result = await supabase.from(entry.table_name).update(updates).eq('id', id as string)
        syncError = result.error
      } else if (entry.operation === 'delete') {
        const result = await supabase.from(entry.table_name).delete().eq('id', payload.id as string)
        syncError = result.error
      }

      if (syncError) {
        await db.runAsync(
          `UPDATE offline_queue SET status = 'failed' WHERE id = ?`,
          [entry.id]
        )
        failed++
      } else {
        await db.runAsync(
          `UPDATE offline_queue SET status = 'synced' WHERE id = ?`,
          [entry.id]
        )
        synced++
      }
    } catch (err) {
      await db.runAsync(
        `UPDATE offline_queue SET status = 'failed' WHERE id = ?`,
        [entry.id]
      )
      failed++
    }
  }

  // Clean up synced entries
  await db.runAsync(`DELETE FROM offline_queue WHERE status = 'synced'`)

  return { synced, failed }
}

/**
 * Get count of pending offline mutations
 */
export async function getPendingCount(): Promise<number> {
  const db = await getDatabase()
  const result = await db.getFirstAsync<{ count: number }>(
    `SELECT COUNT(*) as count FROM offline_queue WHERE status = 'pending'`
  )
  return result?.count || 0
}
