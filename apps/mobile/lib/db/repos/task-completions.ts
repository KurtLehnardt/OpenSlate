import type { Driver } from '../driver'
import { emit } from '../bus'
import type { TaskCompletionRecord } from '../rows'
import { generateId } from '../../utils'
import { toIsoUtc } from '../../wallclock'
import type { TaskCompletionsRepo } from './types'

const COLUMNS = 'id, task_id, member_id, completed_at, stars_earned, created_at, updated_at'

const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/

/**
 * A UTC instant normalised to 'YYYY-MM-DDTHH:mm:ss.sssZ' (the stored format).
 * An explicit 'Z' or '+hh:mm' offset is required: a string without one would
 * be read in the device zone, silently shifting the instant. Throws otherwise.
 */
export function normalizeInstant(value: string, field: string): string {
  const t = typeof value === 'string' && INSTANT_RE.test(value) ? new Date(value) : null
  if (!t || Number.isNaN(t.getTime())) {
    throw new Error(`${field} must be an ISO-8601 instant with a 'Z' or '+hh:mm' offset; got ${JSON.stringify(value)}`)
  }
  return toIsoUtc(t)
}

/**
 * Insert one completion whose stars_earned is the task's CURRENT star_value,
 * read in the same statement. The member must be active (not soft-deleted)
 * and belong to the task's household. With `onceSinceIso` the insert is
 * skipped when that member already completed the task at or after it, and
 * null is resolved. Call inside a transaction (the skipped/rejected
 * distinction reads after the INSERT). Rejects when task or member is unusable.
 */
export async function insertCompletion(
  d: Driver,
  taskId: string,
  memberId: string,
  opts: { id?: string; completedAt?: string; onceSinceIso?: string } = {}
): Promise<TaskCompletionRecord | null> {
  const id = opts.id ?? generateId()
  const completedAt = normalizeInstant(opts.completedAt ?? toIsoUtc(new Date()), 'completedAt')
  const once = opts.onceSinceIso === undefined ? undefined : normalizeInstant(opts.onceSinceIso, 'onceSinceIso')
  const { changes } = await d.run(
    `INSERT INTO task_completions (id, task_id, member_id, completed_at, stars_earned)
     SELECT ?, t.id, m.id, ?, t.star_value
       FROM tasks t
       JOIN members m ON m.id = ? AND m.deleted_at IS NULL AND m.household_id = t.household_id
      WHERE t.id = ?${
        once === undefined
          ? ''
          : ` AND NOT EXISTS (SELECT 1 FROM task_completions x
                               WHERE x.task_id = t.id AND x.member_id = m.id AND x.completed_at >= ?)`
      }`,
    once === undefined ? [id, completedAt, memberId, taskId] : [id, completedAt, memberId, taskId, once]
  )
  if (changes === 0) {
    const usable = once === undefined ? null : await d.get(
      `SELECT 1 AS ok FROM tasks t JOIN members m ON m.id = ? AND m.deleted_at IS NULL AND m.household_id = t.household_id
        WHERE t.id = ?`,
      [memberId, taskId]
    )
    if (usable) return null
    throw new Error(`Cannot complete task ${taskId}: task not found, or member ${memberId} is missing, removed or in another household`)
  }
  return (await d.get<TaskCompletionRecord>(`SELECT ${COLUMNS} FROM task_completions WHERE id = ?`, [id]))!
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
      return row!
    },

    /**
     * Only completed_at can change: stars_earned is the snapshot taken at
     * completion time, task_id only ever becomes null through deleting the
     * task, and member_id is pinned (a different value throws, the same
     * value is a no-op).
     */
    async update(id, patch) {
      if (patch.stars_earned !== undefined) throw new Error('stars_earned cannot be set: it is snapshotted from the task')
      if (patch.task_id !== undefined) throw new Error('task_id cannot be changed on an existing completion')
      if (patch.member_id !== undefined) {
        const existing = await repo.get(id)
        if (existing && existing.member_id !== patch.member_id) throw new Error('member_id cannot be changed on an existing completion')
      }
      const sets: string[] = []
      const params: (string | number)[] = []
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
