import type { SupabaseClient } from '@supabase/supabase-js'
import { getDatabase } from './sqlite'
import { db } from './supabase'
import type { TableName } from './database.types'
import { logError, logWarn } from './logger'

/**
 * Write path for every mutation in the app.
 *
 * The write is sent to Supabase **first**. The local queue is only a fallback
 * for writes that could not reach the server (offline, timeout, 5xx). Before
 * this, every mutation went into SQLite and was flushed only on an
 * offline -> online transition, so a continuously-online user's writes never
 * reached the server at all: `onSuccess` invalidated the query, TanStack
 * refetched from Supabase, and the change vanished.
 */

/** Whitelist of allowed columns per table to prevent SQL injection */
const ALLOWED_COLUMNS: Record<string, string[]> = {
  events: ['id', 'household_id', 'member_id', 'title', 'description', 'start_time', 'end_time', 'all_day', 'location', 'color_override', 'recurrence_rule', 'recurrence_parent_id', 'reminder_minutes', 'google_event_id', 'synced_calendar_id', 'created_at', 'updated_at'],
}

/**
 * Conflict targets used when an upsert reaches Supabase.
 *
 * PostgREST needs an explicit `on_conflict` whenever the intended arbiter is
 * not the primary key. `meals` is unique on (household_id, date, meal_type)
 * and `notification_preferences` is unique on member_id, so without these a
 * re-plan / re-save raises 23505.
 *
 * `push_subscriptions` deliberately has no entry: 00032 backs it with a
 * *partial* unique index (`WHERE platform IN ('ios','android')`), and
 * PostgREST cannot infer a partial index, so any upsert naming
 * `member_id,platform` fails with 42P10 and parks a permanently-failed row in
 * the queue. `hooks/usePushRegistration.ts` does an explicit
 * update-then-insert instead.
 */
const DEFAULT_CONFLICT_TARGETS: Partial<Record<TableName, string>> = {
  meals: 'household_id,date,meal_type',
  notification_preferences: 'member_id',
}

const MAX_ATTEMPTS = 8
const BASE_BACKOFF_MS = 5_000
const MAX_BACKOFF_MS = 30 * 60_000
/** Failed entries are kept this long so the UI can show/retry them. */
const FAILED_RETENTION_MS = 30 * 24 * 60 * 60_000

export type QueueOperation = 'insert' | 'update' | 'delete' | 'upsert'

export interface QueueMutationArgs {
  table: TableName
  operation: QueueOperation
  data: Record<string, unknown>
  match?: Record<string, unknown>
  /** Override the upsert conflict target (defaults per table). */
  onConflict?: string
}

export interface MutationOutcome {
  /** True when the write reached Supabase. */
  synced: boolean
  /** Set when the write was deferred to the offline queue. */
  queueId?: string
}

interface QueueEntry {
  id: string
  table_name: string
  operation: QueueOperation
  payload: string
  on_conflict: string | null
  attempts: number
  last_error: string | null
  next_attempt_at: string | null
  created_at: string
  status: 'pending' | 'synced' | 'failed'
  /** Supabase user whose session created the entry; null for pre-v3 rows. */
  user_id: string | null
}

export interface FailedMutation {
  id: string
  table: string
  operation: QueueOperation
  attempts: number
  lastError: string | null
  createdAt: string
}

/**
 * The queue is table-agnostic by design, so it dispatches through an untyped
 * handle on the same client. Call sites get their type-safety from the
 * `TableName` union above and from the typed hooks in `hooks/mutations/*`.
 */
const dynamicDb = db as unknown as SupabaseClient

// ---------------------------------------------------------------------------
// Queue ownership
// ---------------------------------------------------------------------------

/**
 * `offline_queue` is one device-local table shared by every account that signs
 * in on that device, so each entry records the user whose session created it
 * and the flush only ever replays entries belonging to the signed-in user.
 *
 * Without that, user A could sign out with writes still pending and user B's
 * session would flush them: in the same household — the norm for a family
 * product — the write lands silently under B; in a different household RLS
 * rejects it and the write is lost.
 *
 * Clearing the queue on sign-out would close the same hole, but it destroys
 * legitimate unsynced work, which is the one thing the queue exists to
 * prevent. A stamped entry simply waits until its owner signs back in.
 */
let ownerUserId: string | null = null
/**
 * Whether `ownerUserId` reflects a real answer yet. Tracked separately from
 * `ownerUserId === null` so that "signed out" is never mistaken for "not asked
 * yet": `getSession()` must not be called from inside the auth callback below
 * (it contends for the same auth lock), and once the listener has fired once
 * there is no reason to ask again.
 */
let ownerKnown = false

db.auth.onAuthStateChange((_event, session) => {
  const nextOwnerId = session?.user?.id ?? null
  const changed = !ownerKnown || nextOwnerId !== ownerUserId
  ownerUserId = nextOwnerId
  ownerKnown = true
  // Every count below is per-user, so they have to be recomputed whenever the
  // session changes — otherwise the previous user's badge carries over.
  if (changed) void refreshQueueStatus()
})

async function currentOwnerId(): Promise<string | null> {
  if (ownerKnown) return ownerUserId
  try {
    const { data } = await db.auth.getSession()
    ownerUserId = data.session?.user?.id ?? null
    ownerKnown = true
  } catch (err) {
    logError('offline-queue', err, { phase: 'currentOwnerId' })
    return null
  }
  return ownerUserId
}

// ---------------------------------------------------------------------------
// Observable status (consumed by hooks/useOfflineQueue.ts)
// ---------------------------------------------------------------------------

export interface QueueStatus {
  /** Writes waiting to be retried. */
  pending: number
  /** Writes that exhausted retries or were rejected outright. */
  failed: number
  /** A flush is in progress. */
  syncing: boolean
  lastError: string | null
}

const EMPTY_STATUS: QueueStatus = { pending: 0, failed: 0, syncing: false, lastError: null }

let status: QueueStatus = EMPTY_STATUS
const listeners = new Set<() => void>()

export function getQueueStatus(): QueueStatus {
  return status
}

export function subscribeToQueueStatus(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function setStatus(next: Partial<QueueStatus>) {
  const merged = { ...status, ...next }
  if (
    merged.pending === status.pending &&
    merged.failed === status.failed &&
    merged.syncing === status.syncing &&
    merged.lastError === status.lastError
  ) {
    return
  }
  status = merged
  listeners.forEach((listener) => listener())
}

/** Recount pending/failed from SQLite and publish to subscribers. */
export async function refreshQueueStatus(): Promise<QueueStatus> {
  try {
    const userId = await currentOwnerId()
    if (!userId) {
      // Signed out: nothing in the queue belongs to the current session.
      setStatus({ pending: 0, failed: 0 })
      return status
    }
    const database = await getDatabase()
    const row = await database.getFirstAsync<{ pending: number; failed: number }>(
      `SELECT
         SUM(CASE WHEN status = 'pending' AND user_id = ? THEN 1 ELSE 0 END) AS pending,
         SUM(CASE WHEN status = 'failed' AND (user_id = ? OR user_id IS NULL) THEN 1 ELSE 0 END) AS failed
       FROM offline_queue`,
      [userId, userId]
    )
    setStatus({ pending: row?.pending ?? 0, failed: row?.failed ?? 0 })
  } catch (err) {
    logError('offline-queue', err, { phase: 'refreshQueueStatus' })
  }
  return status
}

// ---------------------------------------------------------------------------
// Supabase execution
// ---------------------------------------------------------------------------

interface ExecutionResult {
  ok: boolean
  /** Whether it is worth retrying later (network/timeout/5xx/expired token). */
  transient: boolean
  message?: string
  code?: string
}

/**
 * postgrest-js converts a rejected fetch into `{ status: 0, code: '' }`, so a
 * status of 0 is the reliable "never reached the server" signal. 5xx/408/429
 * mean the server is unhealthy or throttling; 401 means the access token
 * expired mid-flight and will be refreshed before the retry. Everything else
 * (RLS denial, constraint violation, bad payload) will fail identically
 * forever, so it is surfaced to the caller instead of being queued.
 */
function classify(status: number): boolean {
  return status === 0 || status === 401 || status === 408 || status === 429 || status >= 500
}

async function executeAgainstSupabase(
  table: string,
  operation: QueueOperation,
  payload: Record<string, unknown>,
  onConflict?: string | null
): Promise<ExecutionResult> {
  try {
    const query = dynamicDb.from(table)
    let response

    if (operation === 'insert') {
      response = await query.insert(payload)
    } else if (operation === 'upsert') {
      const conflictTarget =
        onConflict ?? DEFAULT_CONFLICT_TARGETS[table as TableName] ?? undefined
      response = conflictTarget
        ? await query.upsert(payload, { onConflict: conflictTarget })
        : await query.upsert(payload)
    } else if (operation === 'update') {
      const { id, ...updates } = payload
      if (!id) {
        return { ok: false, transient: false, message: 'Update requires an id' }
      }
      response = await query.update(updates).eq('id', id as string)
    } else {
      if (!payload.id) {
        return { ok: false, transient: false, message: 'Delete requires an id' }
      }
      response = await query.delete().eq('id', payload.id as string)
    }

    if (response.error) {
      return {
        ok: false,
        transient: classify(response.status),
        message: response.error.message,
        code: response.error.code,
      }
    }
    return { ok: true, transient: false }
  } catch (err) {
    // Anything thrown outside the PostgREST response contract (e.g. the
    // client itself failing to build a request) is treated as transient so it
    // is not silently dropped.
    return {
      ok: false,
      transient: true,
      message: err instanceof Error ? err.message : String(err),
    }
  }
}

// ---------------------------------------------------------------------------
// Public write API
// ---------------------------------------------------------------------------

function generateQueueId(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

interface NormalizedMutation {
  table: TableName
  operation: QueueOperation
  payload: Record<string, unknown>
  onConflict?: string
}

function normalizeArgs(
  tableOrArgs: TableName | QueueMutationArgs,
  operationArg?: QueueOperation,
  payloadArg?: Record<string, unknown>,
  matchArg?: Record<string, unknown>
): NormalizedMutation {
  if (typeof tableOrArgs === 'object') {
    return {
      table: tableOrArgs.table,
      operation: tableOrArgs.operation,
      payload: tableOrArgs.match
        ? { ...tableOrArgs.data, ...tableOrArgs.match }
        : tableOrArgs.data,
      onConflict: tableOrArgs.onConflict,
    }
  }
  return {
    table: tableOrArgs,
    operation: operationArg!,
    payload: matchArg ? { ...(payloadArg ?? {}), ...matchArg } : (payloadArg ?? {}),
  }
}

/**
 * Write a mutation through to Supabase, falling back to the offline queue when
 * the network call could not be completed.
 *
 * Supports two call signatures:
 *   queueMutation({ table, operation, data, match, onConflict })
 *   queueMutation(tableName, operation, payload, match)
 *
 * @throws when Supabase rejects the write for a reason that retrying cannot
 *         fix (RLS, constraint violation, malformed payload). Callers surface
 *         this through TanStack Query's `onError`.
 */
export async function queueMutation(
  tableOrArgs: TableName | QueueMutationArgs,
  operationArg?: QueueOperation,
  payloadArg?: Record<string, unknown>,
  matchArg?: Record<string, unknown>
): Promise<MutationOutcome> {
  const { table, operation, payload, onConflict } = normalizeArgs(
    tableOrArgs,
    operationArg,
    payloadArg,
    matchArg
  )

  // Ordering: if earlier writes are still waiting, drain them first. Sending
  // this one straight to the server while an older write to the same row sits
  // in the queue would let the stale write win when it eventually flushes.
  if (status.pending > 0) {
    await flushOfflineQueue()

    if (status.pending > 0) {
      // Still blocked (offline), so queue behind the existing entries.
      const deferredId = await enqueue({ table, operation, payload, onConflict })
      await applyToLocalCache(table, operation, payload)
      await refreshQueueStatus()
      return { synced: false, queueId: deferredId }
    }
  }

  const result = await executeAgainstSupabase(table, operation, payload, onConflict)

  if (result.ok) {
    return { synced: true }
  }

  if (!result.transient) {
    logError('offline-queue', new Error(result.message ?? 'Mutation rejected'), {
      table,
      operation,
      code: result.code,
    })
    // Retrying will not help, but the write still must not disappear: record it
    // as failed so `useOfflineQueue` can surface "couldn't save" even when the
    // caller does not handle the rejection.
    try {
      const rejectedId = await enqueue({ table, operation, payload, onConflict }, result.message)
      await markFailed(rejectedId, result.message ?? 'Rejected by server')
      await refreshQueueStatus()
    } catch (err) {
      logError('offline-queue', err, { phase: 'recordRejected', table, operation })
    }
    throw new Error(result.message ?? `Failed to save changes to ${table}`)
  }

  const queueId = await enqueue({ table, operation, payload, onConflict }, result.message)
  // Only the offline path needs the SQLite mirror: when the write reaches the
  // server, TanStack refetches the authoritative row.
  await applyToLocalCache(table, operation, payload)
  await refreshQueueStatus()
  return { synced: false, queueId }
}

async function enqueue(
  mutation: NormalizedMutation,
  lastError?: string
): Promise<string> {
  const database = await getDatabase()
  const id = generateQueueId()
  const userId = await currentOwnerId()
  if (!userId) {
    // A write without a session cannot be attributed, and an unowned row is
    // skipped by the flush — log it rather than let it vanish quietly.
    logWarn('offline-queue', 'Queued a mutation with no signed-in user', {
      table: mutation.table,
      operation: mutation.operation,
    })
  }
  await database.runAsync(
    `INSERT INTO offline_queue (id, table_name, operation, payload, on_conflict, attempts, last_error, next_attempt_at, status, user_id)
     VALUES (?, ?, ?, ?, ?, 0, ?, NULL, 'pending', ?)`,
    [
      id,
      mutation.table,
      mutation.operation,
      JSON.stringify(mutation.payload),
      mutation.onConflict ?? null,
      lastError ?? null,
      userId,
    ]
  )
  return id
}

// ---------------------------------------------------------------------------
// Local (SQLite) mirror
// ---------------------------------------------------------------------------

/**
 * Mirror a deferred mutation into the local cache so it stays visible while
 * offline.
 *
 * Only `events` is handled: it is the single table with an offline read path
 * (`useEventsQuery` falls back to `getCachedEvents`). The other SQLite tables
 * are written but never read, and tasks/meals/recipes/members/etc. have no
 * local table at all — mirroring them would be dead code. See the PR notes.
 */
async function applyToLocalCache(
  tableName: string,
  operation: QueueOperation,
  payload: Record<string, unknown>
) {
  if (tableName !== 'events') return

  try {
    const database = await getDatabase()

    if (operation === 'insert' || operation === 'upsert') {
      await database.runAsync(
        `INSERT OR REPLACE INTO events (id, household_id, member_id, title, description, start_time, end_time, all_day, location, color_override, recurrence_rule, recurrence_parent_id, reminder_minutes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          payload.id,
          payload.household_id,
          payload.member_id,
          payload.title,
          payload.description,
          payload.start_time,
          payload.end_time,
          payload.all_day ? 1 : 0,
          payload.location,
          payload.color_override,
          payload.recurrence_rule,
          payload.recurrence_parent_id,
          payload.reminder_minutes,
          payload.created_at || new Date().toISOString(),
          payload.updated_at || new Date().toISOString(),
        ] as (string | number | null)[]
      )
      return
    }

    if (operation === 'update' && payload.id) {
      const allowedCols = ALLOWED_COLUMNS[tableName] ?? []
      const entries = Object.entries(payload).filter(
        ([key]) => key !== 'id' && allowedCols.includes(key)
      )
      if (entries.length === 0) return

      const sets = entries.map(([key]) => `${key} = ?`).join(', ')
      const values = entries.map(([, value]) =>
        typeof value === 'boolean' ? (value ? 1 : 0) : value
      ) as (string | number | null)[]

      await database.runAsync(`UPDATE events SET ${sets} WHERE id = ?`, [
        ...values,
        payload.id as string,
      ])
      return
    }

    if (operation === 'delete' && payload.id) {
      await database.runAsync('DELETE FROM events WHERE id = ?', [payload.id as string])
    }
  } catch (err) {
    // A cache-mirror failure must not lose the queued mutation.
    logError('offline-queue', err, { phase: 'applyToLocalCache', tableName, operation })
  }
}

// ---------------------------------------------------------------------------
// Flush / retry
// ---------------------------------------------------------------------------

function backoffMs(attempts: number): number {
  return Math.min(BASE_BACKOFF_MS * 2 ** Math.max(attempts - 1, 0), MAX_BACKOFF_MS)
}

let flushInFlight: Promise<{ synced: number; failed: number; deferred: number }> | null = null

/**
 * Drain everything that is due. Safe to call concurrently — overlapping calls
 * share the in-flight run so entries are never sent twice.
 */
export async function flushOfflineQueue(): Promise<{
  synced: number
  failed: number
  deferred: number
}> {
  if (flushInFlight) return flushInFlight
  flushInFlight = runFlush().finally(() => {
    flushInFlight = null
  })
  return flushInFlight
}

async function runFlush(): Promise<{ synced: number; failed: number; deferred: number }> {
  let synced = 0
  let failed = 0
  let deferred = 0

  setStatus({ syncing: true })

  try {
    const userId = await currentOwnerId()
    if (!userId) {
      // Nobody is signed in, so every pending entry belongs to a session that
      // is not active. Replaying one here is exactly the cross-user write this
      // ownership stamp exists to prevent.
      return { synced, failed, deferred }
    }

    const database = await getDatabase()
    const now = new Date().toISOString()

    const due = await database.getAllAsync<QueueEntry>(
      `SELECT * FROM offline_queue
       WHERE status = 'pending' AND user_id = ?
         AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
       ORDER BY created_at ASC`,
      [userId, now]
    )

    for (const entry of due) {
      let payload: Record<string, unknown>
      try {
        payload = JSON.parse(entry.payload) as Record<string, unknown>
      } catch (err) {
        // Unparseable payload can never succeed — mark it failed so it is
        // visible rather than retried forever.
        await markFailed(entry.id, 'Corrupted queue payload')
        logError('offline-queue', err, { phase: 'parse', entryId: entry.id })
        failed++
        continue
      }

      const result = await executeAgainstSupabase(
        entry.table_name,
        entry.operation,
        payload,
        entry.on_conflict
      )

      if (result.ok) {
        await database.runAsync('DELETE FROM offline_queue WHERE id = ?', [entry.id])
        synced++
        continue
      }

      const attempts = entry.attempts + 1

      if (!result.transient) {
        await markFailed(entry.id, result.message ?? 'Rejected by server', attempts)
        logError('offline-queue', new Error(result.message ?? 'Rejected by server'), {
          phase: 'flush',
          table: entry.table_name,
          operation: entry.operation,
          code: result.code,
        })
        failed++
        continue
      }

      if (attempts >= MAX_ATTEMPTS) {
        await markFailed(entry.id, result.message ?? 'Retry limit reached', attempts)
        logWarn('offline-queue', 'Mutation exhausted retries', {
          table: entry.table_name,
          operation: entry.operation,
          attempts,
        })
        failed++
        continue
      }

      const nextAttemptAt = new Date(Date.now() + backoffMs(attempts)).toISOString()
      await database.runAsync(
        `UPDATE offline_queue SET attempts = ?, last_error = ?, next_attempt_at = ? WHERE id = ?`,
        [attempts, result.message ?? null, nextAttemptAt, entry.id]
      )
      deferred++
      // The network is clearly still down; stop hammering it this round.
      break
    }

    // Drop long-dead failures so the table cannot grow without bound.
    const cutoff = new Date(Date.now() - FAILED_RETENTION_MS).toISOString()
    await database.runAsync(
      `DELETE FROM offline_queue WHERE status = 'failed' AND created_at < ?`,
      [cutoff]
    )
  } catch (err) {
    logError('offline-queue', err, { phase: 'flush' })
    setStatus({ lastError: err instanceof Error ? err.message : String(err) })
  } finally {
    setStatus({ syncing: false })
    await refreshQueueStatus()
  }

  return { synced, failed, deferred }
}

async function markFailed(entryId: string, message: string, attempts?: number) {
  const database = await getDatabase()
  if (attempts === undefined) {
    await database.runAsync(
      `UPDATE offline_queue SET status = 'failed', last_error = ? WHERE id = ?`,
      [message, entryId]
    )
    return
  }
  await database.runAsync(
    `UPDATE offline_queue SET status = 'failed', attempts = ?, last_error = ? WHERE id = ?`,
    [attempts, message, entryId]
  )
}

// ---------------------------------------------------------------------------
// Inspection / recovery helpers (consumed by the UI)
// ---------------------------------------------------------------------------

export async function getPendingCount(): Promise<number> {
  const userId = await currentOwnerId()
  if (!userId) return 0
  const database = await getDatabase()
  const result = await database.getFirstAsync<{ count: number }>(
    `SELECT COUNT(*) as count FROM offline_queue WHERE status = 'pending' AND user_id = ?`,
    [userId]
  )
  return result?.count ?? 0
}

export async function getFailedCount(): Promise<number> {
  const userId = await currentOwnerId()
  if (!userId) return 0
  const database = await getDatabase()
  const result = await database.getFirstAsync<{ count: number }>(
    `SELECT COUNT(*) as count FROM offline_queue
     WHERE status = 'failed' AND (user_id = ? OR user_id IS NULL)`,
    [userId]
  )
  return result?.count ?? 0
}

/**
 * Failed entries the signed-in user may act on: their own, plus rows carried
 * over from before v3 that have no recorded owner. Unowned rows are shown so
 * the work is recoverable, but they are never replayed automatically — only
 * `retryFailedMutations` claims them, and that is user-initiated.
 */
export async function getFailedMutations(): Promise<FailedMutation[]> {
  const userId = await currentOwnerId()
  if (!userId) return []
  const database = await getDatabase()
  const rows = await database.getAllAsync<QueueEntry>(
    `SELECT * FROM offline_queue
     WHERE status = 'failed' AND (user_id = ? OR user_id IS NULL)
     ORDER BY created_at DESC`,
    [userId]
  )
  return rows.map((row) => ({
    id: row.id,
    table: row.table_name,
    operation: row.operation,
    attempts: row.attempts,
    lastError: row.last_error,
    createdAt: row.created_at,
  }))
}

/** Move failed entries back into the pending set and flush immediately. */
export async function retryFailedMutations(): Promise<{
  synced: number
  failed: number
  deferred: number
}> {
  const userId = await currentOwnerId()
  if (!userId) return { synced: 0, failed: 0, deferred: 0 }
  const database = await getDatabase()
  // Retrying an unowned (pre-v3) row claims it for the signed-in user, which
  // is the only path by which one is ever sent, and it is deliberate.
  await database.runAsync(
    `UPDATE offline_queue
        SET status = 'pending', attempts = 0, next_attempt_at = NULL, user_id = ?
      WHERE status = 'failed' AND (user_id = ? OR user_id IS NULL)`,
    [userId, userId]
  )
  await refreshQueueStatus()
  return flushOfflineQueue()
}

/** Permanently drop failed entries (user-initiated "discard changes"). */
export async function discardFailedMutations(): Promise<void> {
  const userId = await currentOwnerId()
  if (!userId) return
  const database = await getDatabase()
  await database.runAsync(
    `DELETE FROM offline_queue WHERE status = 'failed' AND (user_id = ? OR user_id IS NULL)`,
    [userId]
  )
  await refreshQueueStatus()
}
