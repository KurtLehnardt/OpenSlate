import { getDatabase } from './sqlite'
import { supabase } from './supabase'

interface QueueEntry {
  id: string
  table_name: string
  operation: 'insert' | 'update' | 'delete'
  payload: string
  created_at: string
  status: 'pending' | 'synced' | 'failed'
}

/**
 * Add a mutation to the offline queue.
 * This is the single source of truth for pending mutations.
 * TanStack Query reads from SQLite — it does NOT manage independent optimistic state.
 */
export async function queueMutation(
  tableName: string,
  operation: 'insert' | 'update' | 'delete',
  payload: Record<string, any>
): Promise<string> {
  const db = await getDatabase()
  const id = crypto.randomUUID()

  await db.runAsync(
    `INSERT INTO offline_queue (id, table_name, operation, payload, status) VALUES (?, ?, ?, ?, 'pending')`,
    [id, tableName, operation, JSON.stringify(payload)]
  )

  // Also update local SQLite cache for immediate optimistic display
  if (operation === 'insert') {
    await applyToLocalCache(tableName, 'insert', payload)
  } else if (operation === 'update') {
    await applyToLocalCache(tableName, 'update', payload)
  } else if (operation === 'delete') {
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
  payload: Record<string, any>
) {
  const db = await getDatabase()

  if (tableName === 'events') {
    if (operation === 'insert') {
      await db.runAsync(
        `INSERT OR REPLACE INTO events (id, household_id, member_id, title, description, start_time, end_time, all_day, location, color_override, recurrence_rule, reminder_minutes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [payload.id, payload.household_id, payload.member_id, payload.title, payload.description, payload.start_time, payload.end_time, payload.all_day ? 1 : 0, payload.location, payload.color_override, payload.recurrence_rule, payload.reminder_minutes, payload.created_at || new Date().toISOString(), payload.updated_at || new Date().toISOString()]
      )
    } else if (operation === 'update' && payload.id) {
      const sets = Object.entries(payload)
        .filter(([key]) => key !== 'id')
        .map(([key]) => `${key} = ?`)
        .join(', ')
      const values = Object.entries(payload)
        .filter(([key]) => key !== 'id')
        .map(([, value]) => typeof value === 'boolean' ? (value ? 1 : 0) : value)

      if (sets) {
        await db.runAsync(
          `UPDATE events SET ${sets} WHERE id = ?`,
          [...values, payload.id]
        )
      }
    } else if (operation === 'delete' && payload.id) {
      await db.runAsync('DELETE FROM events WHERE id = ?', [payload.id])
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
      const payload = JSON.parse(entry.payload)
      let error: any = null

      if (entry.operation === 'insert') {
        const result = await supabase.from(entry.table_name).insert(payload)
        error = result.error
      } else if (entry.operation === 'update') {
        const { id, ...updates } = payload
        const result = await supabase.from(entry.table_name).update(updates).eq('id', id)
        error = result.error
      } else if (entry.operation === 'delete') {
        const result = await supabase.from(entry.table_name).delete().eq('id', payload.id)
        error = result.error
      }

      if (error) {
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
