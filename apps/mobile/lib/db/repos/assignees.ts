/**
 * The member sets of events and tasks (schema v4: event_members,
 * task_members), shared by the events and tasks repositories, and the meals
 * and meal series repositories, whose linked events follow the meal's members
 * (followEventMembers, at the end).
 *
 * The join table holds the member set. The legacy single-member column
 * (events.member_id, tasks.assigned_member_id) is kept in sync as the
 * PRIMARY member: the first id given to setMembers, or NULL when the set is
 * empty (see the v4 notes in migrations.ts). Reads put the primary first,
 * then the others in household order (members.sort_order, then id).
 *
 * Reconciliation: an app build from before v4 (or a hand-edited backup) can
 * change the legacy column without touching the join table. Every read
 * therefore treats a legacy member that is missing from the join rows as the
 * primary member, in front of the join rows (nothing is hidden, nothing is
 * dropped), and the next write of that row persists the reconciled set
 * (reconcileLegacy / writeMembers). Backup restore applies the same rule
 * (lib/db/backup.ts).
 */
import type { Driver, SqlValue } from '../driver'
import { avatarOf } from '../../member-assign'
import { generateId } from '../../utils'

export interface AssigneeTable {
  /** Join table name. */
  join: 'event_members' | 'task_members'
  /** Parent table name. */
  parent: 'events' | 'tasks'
  /** The join table's column naming the parent row. */
  parentKey: 'event_id' | 'task_id'
  /** The parent's legacy single-member column. */
  legacy: 'member_id' | 'assigned_member_id'
}

export const EVENT_ASSIGNEES: AssigneeTable = {
  join: 'event_members',
  parent: 'events',
  parentKey: 'event_id',
  legacy: 'member_id',
}

export const TASK_ASSIGNEES: AssigneeTable = {
  join: 'task_members',
  parent: 'tasks',
  parentKey: 'task_id',
  legacy: 'assigned_member_id',
}

/** A member joined onto an event or task view. */
export interface AssignedMember {
  id: string
  name: string
  color: string
  /** members.avatar_url as stored (#257), absent without one. */
  avatar_url?: string
}

/**
 * Member ids without duplicates, in the given order. Throws on anything that
 * is not an array of non-empty strings, before any SQL runs.
 */
export function normaliseMemberIds(ids: unknown, what = 'memberIds'): string[] {
  if (!Array.isArray(ids)) throw new Error(`${what} must be an array of member ids`)
  const out: string[] = []
  for (const id of ids) {
    if (typeof id !== 'string' || id === '') throw new Error(`${what} must contain only member ids`)
    if (!out.includes(id)) out.push(id)
  }
  return out
}

/**
 * SQL for a correlated subquery (alias `p` for the parent row) that yields the
 * parent's members as a JSON array of {id, name, color, avatar_url, sort_order, primary},
 * so a list read stays one query. Order is applied in JS (decodeAssigned):
 * json_group_array does not promise an order.
 */
export function assignedMembersSql(t: AssigneeTable, alias = 'p'): string {
  // The legacy member is included even without a join row (reconciliation,
  // see the header): it is the primary member either way.
  return `(SELECT json_group_array(json_object(
             'id', m.id, 'name', m.name, 'color', m.color, 'avatar_url', m.avatar_url, 'sort_order', m.sort_order,
             'primary', m.id IS ${alias}.${t.legacy}))
           FROM members m
          WHERE m.id IN (SELECT j.member_id FROM ${t.join} j WHERE j.${t.parentKey} = ${alias}.id)
             OR m.id = ${alias}.${t.legacy})`
}

/**
 * SQL condition (alias `p`): the row has `?` among its members, through a
 * join row or the legacy column (a row reconciled on read, see the header).
 * It has two placeholders: bind the member id twice.
 */
export function hasMemberSql(t: AssigneeTable, alias = 'p'): string {
  return `(EXISTS (SELECT 1 FROM ${t.join} j WHERE j.${t.parentKey} = ${alias}.id AND j.member_id = ?) OR ${alias}.${t.legacy} = ?)`
}

/**
 * Persist the read-side reconciliation for one row: when the legacy column
 * names a member of the household with no join row, add that join row.
 * Resolves whether a row was added. Call inside the write's transaction.
 */
export async function reconcileLegacy(d: Driver, t: AssigneeTable, parentId: string): Promise<boolean> {
  const { changes } = await d.run(
    `INSERT INTO ${t.join} (id, ${t.parentKey}, member_id)
     SELECT ?, p.id, p.${t.legacy} FROM ${t.parent} p
       JOIN members m ON m.id = p.${t.legacy} AND m.household_id = p.household_id
      WHERE p.id = ?
        AND NOT EXISTS (SELECT 1 FROM ${t.join} j WHERE j.${t.parentKey} = p.id AND j.member_id = p.${t.legacy})`,
    [generateId(), parentId]
  )
  return changes > 0
}

interface RawAssigned {
  id: string
  name: string
  color: string
  avatar_url: string | null
  sort_order: number
  primary: number | boolean
}

/**
 * Decode the assignedMembersSql column: primary first, then sort_order, then
 * id. The SQL already includes the legacy member (reconciliation). When the
 * legacy column names no member row at all, its id is still listed first, so
 * a member is never hidden; `legacyMember` supplies its name and color when
 * known.
 */
export function decodeAssigned(
  json: unknown,
  legacyId: string | null | undefined,
  legacyMember?: AssignedMember | null
): AssignedMember[] {
  let raw: RawAssigned[] = []
  if (typeof json === 'string') {
    try {
      const parsed: unknown = JSON.parse(json)
      if (Array.isArray(parsed)) raw = parsed as RawAssigned[]
    } catch {
      raw = []
    }
  }
  raw.sort((a, b) => {
    const pa = a.primary ? 1 : 0
    const pb = b.primary ? 1 : 0
    if (pa !== pb) return pb - pa
    if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
  const out: AssignedMember[] = raw.map((m) => ({ id: m.id, name: m.name, color: m.color, ...avatarOf(m) }))
  if (legacyId && !out.some((m) => m.id === legacyId)) {
    out.unshift(legacyMember ?? { id: legacyId, name: '', color: '' })
  }
  return out
}

/** Member ids of one parent row, primary first (one query). */
export async function readMemberIds(d: Driver, t: AssigneeTable, parentId: string): Promise<string[]> {
  const row = await d.get<{ legacy: string | null; members: string | null }>(
    `SELECT p.${t.legacy} AS legacy, ${assignedMembersSql(t)} AS members FROM ${t.parent} p WHERE p.id = ?`,
    [parentId]
  )
  if (!row) return []
  return decodeAssigned(row.members, row.legacy).map((m) => m.id)
}

/**
 * Replace the member set of one parent row. Runs on the driver it is given,
 * which must already be inside a transaction when the caller writes anything
 * else in the same unit (the repositories call it inside d.tx).
 *
 * - Rows for members no longer in the set are deleted, missing ones are
 *   inserted, rows that stay keep their id (so a re-save logs nothing for
 *   them).
 * - The legacy column becomes ids[0] (or NULL). The update trigger's no-op
 *   guard means an unchanged primary logs nothing.
 * - Every member must exist in the parent's household (soft-deleted members
 *   are allowed, so past events keep their people); otherwise it throws and
 *   the caller's transaction rolls back.
 *
 * Resolves whether anything changed (join rows or the legacy column).
 */
export async function writeMembers(d: Driver, t: AssigneeTable, parentId: string, memberIds: readonly string[]): Promise<boolean> {
  const ids = normaliseMemberIds(memberIds)
  const parent = await d.get<{ household_id: string; legacy: string | null }>(
    `SELECT household_id, ${t.legacy} AS legacy FROM ${t.parent} WHERE id = ?`,
    [parentId]
  )
  if (!parent) throw new Error(`${t.parent} ${parentId} does not exist`)
  if (ids.length > 0) {
    const placeholders = ids.map(() => '?').join(', ')
    const found = await d.get<{ n: number }>(
      `SELECT count(*) AS n FROM members WHERE household_id = ? AND id IN (${placeholders})`,
      [parent.household_id, ...ids]
    )
    if ((found?.n ?? 0) !== ids.length) {
      throw new Error(`${t.join}: every member must belong to the ${t.parent === 'events' ? 'event' : 'task'}'s household`)
    }
  }
  const current = (
    await d.all<{ member_id: string }>(`SELECT member_id FROM ${t.join} WHERE ${t.parentKey} = ?`, [parentId])
  ).map((r) => r.member_id)

  let changed = false
  const removed = current.filter((id) => !ids.includes(id))
  if (removed.length > 0) {
    const res = await d.run(
      `DELETE FROM ${t.join} WHERE ${t.parentKey} = ? AND member_id IN (${removed.map(() => '?').join(', ')})`,
      [parentId, ...removed]
    )
    changed ||= res.changes > 0
  }
  const added = ids.filter((id) => !current.includes(id))
  if (added.length > 0) {
    const params: SqlValue[][] = added.map((m) => [generateId(), parentId, m])
    await d.batch(`INSERT INTO ${t.join} (id, ${t.parentKey}, member_id) VALUES (?, ?, ?)`, params)
    changed = true
  }
  const primary = ids[0] ?? null
  if (parent.legacy !== primary) {
    await d.run(`UPDATE ${t.parent} SET ${t.legacy} = ? WHERE id = ?`, [primary, parentId])
    changed = true
  }
  return changed
}

/**
 * The member set a create or update should write, or undefined for "leave the
 * set alone".
 *
 * - `memberIds` given: that set (the legacy column is derived from it; a
 *   `legacy` value passed alongside is ignored).
 * - Only the legacy column given (callers written before v4): when it names
 *   the current primary, nothing changes (a form that re-saves the same
 *   member keeps the others); otherwise the set becomes just that member, or
 *   empty for null.
 * - Neither: undefined.
 */
export function memberSetFromInput(
  input: { memberIds?: readonly string[] | null },
  legacy: string | null | undefined,
  currentPrimary: string | null | undefined
): string[] | undefined {
  if (input.memberIds !== undefined && input.memberIds !== null) return normaliseMemberIds(input.memberIds)
  if (legacy === undefined) return undefined
  if (legacy === (currentPrimary ?? null) && currentPrimary !== undefined) return undefined
  return legacy === null ? [] : [legacy]
}

/**
 * Set the members of meal `mealId`'s linked event (if it has one) to the
 * meal's members, copying only ids that name an active (not removed) member
 * of the household, as the meal planner reads them (5.4):
 * a member id can arrive by sync while its member record waits in quarantine,
 * and setMembers refuses unknown ids (docs/specs/meal-planner-depth.md 8).
 * Resolves whether anything changed.
 */
export async function followEventMembers(d: Driver, mealId: string, memberIds: readonly string[]): Promise<boolean> {
  const event = await d.get<{ id: string; household_id: string }>('SELECT id, household_id FROM events WHERE meal_id = ?', [mealId])
  if (!event) return false
  let known = new Set<string>()
  if (memberIds.length > 0) {
    const rows = await d.all<{ id: string }>(
      `SELECT id FROM members WHERE household_id = ? AND deleted_at IS NULL AND id IN (${memberIds.map(() => '?').join(', ')})`,
      [event.household_id, ...memberIds]
    )
    known = new Set(rows.map((r) => r.id))
  }
  return writeMembers(d, EVENT_ASSIGNEES, event.id, memberIds.filter((id) => known.has(id)))
}
