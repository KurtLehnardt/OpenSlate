import { emit } from '../bus'
import type { Driver, SqlValue } from '../driver'
import { decodeRow, decodeRows, encodeRow, type MemberRecord } from '../rows'
import { generateId } from '../../utils'
import { toIsoUtc } from '../../wallclock'
import type { MembersRepo, Patch } from './types'

const TABLE = 'members'

/** Columns update() never writes: the id is fixed, updated_at is the trigger's job. */
const NOT_UPDATABLE = new Set(['id', 'created_at', 'updated_at'])

/**
 * Tables a hard delete of a member changes through its foreign keys:
 * events.member_id / tasks.assigned_member_id / reward_redemptions.approved_by
 * are SET NULL, task_completions and reward_redemptions of the member CASCADE.
 */
const HARD_DELETE_TABLES = ['members', 'events', 'event_members', 'tasks', 'task_members', 'task_completions', 'reward_redemptions'] as const

export function createMembersRepo(d: Driver): MembersRepo {
  async function get(id: string): Promise<MemberRecord | null> {
    const raw = await d.get<Record<string, unknown>>('SELECT * FROM members WHERE id = ?', [id])
    return raw ? decodeRow(TABLE, raw) : null
  }

  return {
    get,

    async list(householdId, opts) {
      const rows = await d.all<Record<string, unknown>>(
        `SELECT * FROM members WHERE household_id = ?${opts?.includeDeleted ? '' : ' AND deleted_at IS NULL'}
          ORDER BY sort_order, id`,
        [householdId]
      )
      return decodeRows(TABLE, rows)
    },

    async create(input) {
      const { sort_order: sortOrder, ...fields } = input
      const cols = encodeRow(TABLE, { ...fields, id: input.id ?? generateId() })
      const names = Object.keys(cols)
      const values: SqlValue[] = Object.values(cols)
      // Appended after the household's last member unless an order is given,
      // computed in the same statement.
      let sortSql = '?'
      if (sortOrder === undefined) {
        sortSql = '(SELECT coalesce(max(sort_order) + 1, 0) FROM members WHERE household_id = ?)'
        values.push(input.household_id)
      } else {
        values.push(sortOrder)
      }
      const created = await d.get<Record<string, unknown>>(
        `INSERT INTO members (${names.join(', ')}, sort_order)
           VALUES (${names.map(() => '?').join(', ')}, ${sortSql})
         RETURNING *`,
        values
      )
      emit(TABLE)
      return decodeRow(TABLE, created!)
    },

    async update(id, patch: Patch<MemberRecord>) {
      const cols = encodeRow(TABLE, patch)
      const sets: string[] = []
      const params: SqlValue[] = []
      for (const [col, value] of Object.entries(cols)) {
        if (NOT_UPDATABLE.has(col)) continue
        sets.push(`${col} = ?`)
        params.push(value)
      }
      if (sets.length === 0) return get(id)
      const { changes } = await d.run(`UPDATE members SET ${sets.join(', ')} WHERE id = ?`, [...params, id])
      if (changes === 0) return null
      emit(TABLE)
      return get(id)
    },

    async remove(id) {
      const { changes } = await d.run('DELETE FROM members WHERE id = ?', [id])
      if (changes > 0) HARD_DELETE_TABLES.forEach(emit)
      return changes > 0
    },

    async softDelete(id) {
      const { changes } = await d.run('UPDATE members SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL', [
        toIsoUtc(new Date()),
        id,
      ])
      if (changes > 0) emit(TABLE)
      return changes > 0
    },

    async reorder(orderedIds) {
      // One prepared statement, atomic (d.batch runs in a transaction).
      const { changes } = await d.batch(
        'UPDATE members SET sort_order = ? WHERE id = ?',
        orderedIds.map((id, index) => [index, id])
      )
      if (changes > 0) emit(TABLE)
    },
  }
}
