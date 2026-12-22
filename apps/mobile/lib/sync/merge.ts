/**
 * The conflict rule, the sticky member merge and the natural-key rules
 * (docs/specs/household-sync.md 8.3 to 8.5). Pure functions: every device runs
 * the same ones on the same versions, so every device reaches the same winner.
 */
import { compareStamps, nextStamp } from './stamps'

/** What the conflict rule decides for a pulled record R of row X (8.3). */
export type Decision =
  /** Rule 1: R is this device's own version coming back. */
  | 'own'
  /** Rule 2: R is this device's own save whose acknowledgement was lost. */
  | 'ack_lost'
  /** Rule 3: X has no pending local change: apply R. */
  | 'accept'
  /** Rule 4: concurrent, R wins: apply R and drop X's pending entries. */
  | 'remote_wins'
  /** Rule 4: concurrent, the pending local edit wins: keep it, store R's system fields. */
  | 'local_wins'
  /** 8.4: X has a pending local delete: delete wins, R is skipped and the delete is pushed. */
  | 'local_delete'

export interface DecideInput {
  /** R's change tag and stamp. */
  remote: { changeTag: string; stamp: string }
  /** X's sync_records entry, if any. */
  known: { changeTag: string | null; stamp: string; deleted: boolean } | null
  /** X's current local row, if any. */
  localUpdatedAt: unknown | undefined
  localExists: boolean
  /** The last pending change_log op for X (null: none). */
  pendingOp: 'I' | 'U' | 'D' | null
  deviceId: string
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
  if (input.localExists && remote.stamp === localStamp(input.localUpdatedAt, known?.stamp, deviceId)) return 'ack_lost'
  if (pendingOp === null) return 'accept'
  if (pendingOp === 'D') return 'local_delete'
  if (!input.localExists) return 'remote_wins'
  return compareStamps(remote.stamp, localStamp(input.localUpdatedAt, known?.stamp, deviceId)) > 0 ? 'remote_wins' : 'local_wins'
}

// ---------------------------------------------------------------------------
// Natural keys (8.5)
// ---------------------------------------------------------------------------

export type NaturalKeyRule = 'smaller_id' | 'newer_stamp' | 'pantry_fold'

export interface NaturalKey {
  table: string
  /** The unique key's columns; a row with a NULL in any of them has no key. */
  columns: readonly string[]
  rule: NaturalKeyRule
}

/** The tables with a unique key besides id, in foreign-key order. */
export const NATURAL_KEYS: readonly NaturalKey[] = [
  { table: 'meals', columns: ['household_id', 'date', 'meal_type'], rule: 'newer_stamp' },
  { table: 'events', columns: ['meal_id'], rule: 'newer_stamp' },
  { table: 'pantry_items', columns: ['household_id', 'name_key'], rule: 'pantry_fold' },
  { table: 'event_members', columns: ['event_id', 'member_id'], rule: 'smaller_id' },
  { table: 'task_members', columns: ['task_id', 'member_id'], rule: 'smaller_id' },
]

export const NATURAL_KEY_TABLES: ReadonlySet<string> = new Set(NATURAL_KEYS.map((k) => k.table))

/**
 * The tables whose rows are removed by an ON DELETE CASCADE from a natural-key
 * table: the push sends their deletions with the table's own, ahead of its
 * first save (8.1 step 2). These children never move to another parent, so
 * sending their deletions early cannot cascade away a moved row elsewhere.
 */
export const CASCADE_CHILDREN: Readonly<Record<string, readonly string[]>> = {
  meals: ['events', 'event_members'],
  events: ['events', 'event_members'],
  pantry_items: [],
  event_members: [],
  task_members: [],
}

/** A version taking part in a natural-key collision. */
export interface KeyHolder {
  id: string
  /** The stamp of this version (an incoming record's, or what the local row is or would be pushed with). */
  stamp: string
}

/** The winner of a collision for the 'smaller_id' and 'newer_stamp' rules. */
export function keyWinner<T extends KeyHolder>(rule: 'smaller_id' | 'newer_stamp', holders: readonly T[]): T {
  return [...holders].sort((a, b) => {
    if (rule === 'newer_stamp') {
      const s = compareStamps(b.stamp, a.stamp)
      if (s !== 0) return s
    }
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
