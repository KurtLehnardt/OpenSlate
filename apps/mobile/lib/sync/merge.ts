/**
 * The conflict rule, the sticky member merge and the natural-key rules
 * (docs/specs/household-sync.md 8.3 to 8.5). Pure functions: every device runs
 * the same ones on the same versions, so every device reaches the same winner.
 */
import { compareStamps, nextStamp, stampDevice } from './stamps'

/** What the conflict rule decides for a pulled record R of row X (8.3). */
export type Decision =
  /** Rule 1: R is this device's own version coming back. */
  | 'own'
  /** Rule 2: R is this device's own save whose acknowledgement was lost (its stamp and its row are the local row's). */
  | 'ack_lost'
  /** Rule 3: X has no pending local change: apply R. */
  | 'accept'
  /** Rule 4: concurrent, R wins: apply R and drop X's pending entries. */
  | 'remote_wins'
  /**
   * Rule 4: concurrent, the pending local edit wins: keep it, store R's system
   * fields. Also when R is a save this device sent whose acknowledgement was
   * lost and the row was edited since (8.3 rule 4).
   */
  | 'local_wins'
  /**
   * 8.4: X has a pending local delete: delete wins, R is skipped and the delete
   * is pushed. Also when X has a pending entry but no row here any more (deleted
   * after the push collected its entries, 8.1 step 5): that later delete is pushed.
   */
  | 'local_delete'

export interface DecideInput {
  /** R's change tag and stamp. */
  remote: { changeTag: string; stamp: string }
  /** X's sync_records entry, if any. */
  known: { changeTag: string | null; stamp: string; deleted: boolean } | null
  /** X's current local row, if any. */
  localUpdatedAt: unknown | undefined
  localExists: boolean
  /**
   * Whether R's row is exactly X's current local row. Rule 2 needs it besides
   * the stamp: after an unacknowledged save, a device whose clock is behind
   * gives its next edit the same stamp (the previous stamp + 1 ms), and that
   * edit must not be taken as already saved.
   */
  localMatches: boolean
  /** The last pending change_log op for X (null: none). */
  pendingOp: 'I' | 'U' | 'D' | null
  deviceId: string
  /**
   * Whether R's stamp is one this device recorded as sent for X and never saw
   * acknowledged (kv sync.inflight). A device restored from a backup of this one
   * has the same device id but did not send the later versions: their stamps
   * are not in its set.
   */
  ownSend?: boolean
}

/**
 * The stamp this device gives X's current local row: what its pending edit
 * would be pushed with (8.3).
 */
export function localStamp(updatedAt: unknown, knownStamp: string | null | undefined, deviceId: string): string {
  return nextStamp(updatedAt, knownStamp ?? null, deviceId)
}

export function decide(input: DecideInput): Decision {
  const { remote, known, pendingOp, deviceId } = input
  if (known && known.changeTag !== null && known.changeTag === remote.changeTag) return 'own'
  if (input.localExists && input.localMatches && remote.stamp === localStamp(input.localUpdatedAt, known?.stamp, deviceId)) return 'ack_lost'
  if (pendingOp === null) return 'accept'
  if (pendingOp === 'D' || !input.localExists) return 'local_delete'
  // R is a save this device sent and never saw acknowledged, and the row
  // changed since: the pending edit came after R on this device, even when a
  // clock that stepped back gives it an older stamp than R (8.3 rule 4).
  if (input.ownSend && stampDevice(remote.stamp) === deviceId && !input.localMatches) return 'local_wins'
  return compareStamps(remote.stamp, localStamp(input.localUpdatedAt, known?.stamp, deviceId)) > 0 ? 'remote_wins' : 'local_wins'
}

// ---------------------------------------------------------------------------
// Natural keys (8.5)
// ---------------------------------------------------------------------------

/**
 * How a collision is decided. Each rule reads only what never changes once a
 * row exists (its id and created_at), never a version stamp: a stamp moves
 * with every edit, so two devices could decide the same collision on different
 * versions and each delete the row the other kept (8.5).
 */
export type NaturalKeyRule =
  /** Keep the row with the smaller id. */
  | 'smaller_id'
  /** Keep the row created last (created_at descending), then the smaller id. */
  | 'created_last'
  /** Fold the rows into the oldest with foldDuplicates (lib/db/pantry-keys.ts). */
  | 'pantry_fold'

export interface NaturalKey {
  table: string
  /** The unique key's columns; a row with a NULL in any of them has no key. */
  columns: readonly string[]
  rule: NaturalKeyRule
  /**
   * How a local row is moved off its key while one batch swaps keys between
   * rows (8.5): `null` sets a nullable key column to NULL (a NULL has no key);
   * `unique` sets it to parkedValue(id), which no real row holds. A reference
   * parked that way is checked only at commit (foreign keys are deferred), and
   * the row is always written over or put back before then.
   */
  park: { column: string; value: 'null' | 'unique' }
}

/** The tables with a unique key besides id, in foreign-key order. */
export const NATURAL_KEYS: readonly NaturalKey[] = [
  { table: 'meals', columns: ['household_id', 'date', 'meal_type'], rule: 'created_last', park: { column: 'household_id', value: 'unique' } },
  { table: 'events', columns: ['meal_id'], rule: 'created_last', park: { column: 'meal_id', value: 'null' } },
  { table: 'pantry_items', columns: ['household_id', 'name_key'], rule: 'pantry_fold', park: { column: 'name_key', value: 'unique' } },
  { table: 'event_members', columns: ['event_id', 'member_id'], rule: 'smaller_id', park: { column: 'member_id', value: 'unique' } },
  { table: 'task_members', columns: ['task_id', 'member_id'], rule: 'smaller_id', park: { column: 'member_id', value: 'unique' } },
]

export const NATURAL_KEY_TABLES: ReadonlySet<string> = new Set(NATURAL_KEYS.map((k) => k.table))

/**
 * The value a key column is parked on: made from the row's own id, so no two
 * parked rows share it, and starting with '#', which pantryNameKey never
 * outputs and generated ids never start with. No NUL (expo-sqlite on iOS binds
 * text by C string).
 */
export const parkedValue = (id: string): string => `#park:${id}`

/**
 * The tables whose rows are removed by an ON DELETE CASCADE from a natural-key
 * table: the push sends their deletions with the table's own, ahead of its
 * first save (8.1 step 2). A meal's linked event and an event's member rows
 * never move to another parent. An event's overrides do: a series split ("this
 * and following", lib/event-series.ts) moves them to a new master and can
 * delete the old one. If the old master's deletion reaches another device in an
 * earlier batch than the override's move, that device's cascade removes the
 * override (#286).
 */
export const CASCADE_CHILDREN: Readonly<Record<string, readonly string[]>> = {
  meals: ['events', 'event_members'],
  events: ['events', 'event_members'],
  pantry_items: [],
  event_members: [],
  task_members: [],
}

/** A row taking part in a natural-key collision. */
export interface KeyHolder {
  id: string
  /** The row's created_at ('' when it has none). */
  createdAt: string
}

/** The winner of a collision for the 'smaller_id' and 'created_last' rules. */
export function keyWinner<T extends KeyHolder>(rule: 'smaller_id' | 'created_last', holders: readonly T[]): T {
  return [...holders].sort((a, b) => {
    if (rule === 'created_last' && a.createdAt !== b.createdAt) return a.createdAt > b.createdAt ? -1 : 1
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })[0]
}

// ---------------------------------------------------------------------------
// Sticky member removal (8.4)
// ---------------------------------------------------------------------------

/**
 * In a conflict a non-null members.deleted_at is sticky: the merged row is the
 * winning version with the non-null deleted_at (the winner's if both are set).
 * Returns the deleted_at the merged row must carry, or undefined when the
 * winner's own value stands.
 */
export function stickyDeletedAt(winner: unknown, loser: unknown): string | undefined {
  if (winner === null && typeof loser === 'string') return loser
  return undefined
}
