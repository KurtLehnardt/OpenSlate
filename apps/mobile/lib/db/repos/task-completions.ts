import type { Driver } from '../driver'
import { emit } from '../bus'
import type { TaskCompletionRecord } from '../rows'
import { generateId } from '../../utils'
import { toIsoUtc } from '../../wallclock'
import type { TaskCompletionsRepo } from './types'

const COLUMNS = 'id, task_id, member_id, completed_at, stars_earned, created_at, updated_at'

/** A UTC instant normalised to 'YYYY-MM-DDTHH:mm:ss.sssZ' (the stored format); throws on garbage. */
export function normalizeInstant(value: string, field: string): string {
  const t = new Date(value)
  if (typeof value !== 'string' || Number.isNaN(t.getTime())) {
    throw new Error(`${field} must be a UTC ISO-8601 timestamp; got ${JSON.stringify(value)}`)
  }
  return toIsoUtc(t)
}

/**
 * Insert one completion whose stars_earned is the task's CURRENT star_value,
 * read in the same statement. * Callers pass a driver that is already inside a transaction (or accept
 * autocommit for the one statement). Rejects when the task or member is
 * unknown; resolves the stored row.
 */
export async function insertCompletion(
  d: Driver,
  taskId: string,
  memberId: string,
  opts: { id?: string; completedAt?: string } = {}
): Promise<TaskCompletionRecord> {
  const id = opts.id ?? generateId()
  const completedAt = normalizeInstant(opts.completedAt ?? toIsoUtc(new Date()), 'completedAt')
  const { changes } = await d.run(
    `INSERT INTO task_completions (id, task_id, member_id, completed_at, stars_earned)
     SELECT ?, t.id, m.id, ?, t.star_value
       FROM tasks t JOIN members m ON m.id = ?
      WHERE t.id = ?`,
    [id, completedAt, memberId, taskId]
  )
  if (changes === 0) throw new Error(`Cannot complete task ${taskId}: task or member not found (member ${memberId})`)
  const row = await d.get<TaskCompletionRecord>(`SELECT ${COLUMNS} FROM task_completions WHERE id = ?`, [id])
  return row!
}

const sinceClause = (col: string, sinceIso?: string): [string, string[]] =>
  sinceIso === undefined ? ['', []] : [` AND ${col} >= ?`, [normalizeInstant(sinceIso, 'sinceIso')]]

export function createTaskCompletionsRepo(d: Driver): TaskCompletionsRepo {
  const repo: TaskCompletionsRepo = {
    get: (id) => d.get<TaskCompletionRecord>(`SELECT ${COLUMNS} FROM task_completions WHERE id = ?`, [id]),

    async create(input) {
      const row = await d.tx((t) =>
        insertCompletion(t, input.task_id, input.member_id, { id: input.id, completedAt: input.completed_at })
      )
      emit('task_completions')
      return row
    },

    /**
     * Only member_id and completed_at can change: stars_earned is the
     * snapshot taken at completion time (supplying it throws), and task_id
     * only ever becomes null through deleting the task.
     */
    async update(id, patch) {
      if (patch.stars_earned !== undefined) throw new Error('stars_earned cannot be set: it is snapshotted from the task')
      if (patch.task_id !== undefined) throw new Error('task_id cannot be changed on an existing completion')
      const sets: string[] = []
      const params: (string | number)[] = []
      if (patch.member_id !== undefined) {
        sets.push('member_id = ?')
        params.push(patch.member_id)
      }
      if (patch.completed_at !== undefined) {
        sets.push('completed_at = ?')
        params.push(normalizeInstant(patch.completed_at, 'completed_at'))
      }
      if (sets.length === 0) return repo.get(id)
      const { changes } = await d.run(`UPDATE task_completions SET ${sets.join(', ')} WHERE id = ?`, [...params, id])
      if (changes === 0) return null
      emit('task_completions')
      return repo.get(id)
    },

    async remove(id) {
      const { changes } = await d.run('DELETE FROM task_completions WHERE id = ?', [id])
      if (changes > 0) emit('task_completions')
      return changes > 0
    },

    listForTask(taskId, opts) {
      const limit = opts?.limit
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 0)) {
        return Promise.reject(new Error(`limit must be a non-negative integer; got ${limit}`))
      }
      return d.all<TaskCompletionRecord>(
        `SELECT ${COLUMNS} FROM task_completions WHERE task_id = ?
          ORDER BY completed_at DESC, id${limit === undefined ? '' : ' LIMIT ?'}`,
        limit === undefined ? [taskId] : [taskId, limit]
      )
    },

    listForMember(memberId, opts) {
      const [clause, extra] = sinceClause('completed_at', opts?.sinceIso)
      return d.all<TaskCompletionRecord>(
        `SELECT ${COLUMNS} FROM task_completions WHERE member_id = ?${clause}
          ORDER BY completed_at DESC, id`,
        [memberId, ...extra]
      )
    },

    listForHousehold(householdId, opts) {
      const [clause, extra] = sinceClause('c.completed_at', opts?.sinceIso)
      return d.all<TaskCompletionRecord>(
        `SELECT ${COLUMNS.split(', ').map((c) => `c.${c}`).join(', ')}
           FROM task_completions c JOIN members m ON m.id = c.member_id
          WHERE m.household_id = ?${clause}
          ORDER BY c.completed_at DESC, c.id`,
        [householdId, ...extra]
      )
    },
  }
  return repo
}
