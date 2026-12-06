import type { Driver } from '../driver'
import { emit } from '../bus'
import type { TaskCompletionRecord, TaskRecord } from '../rows'
import { generateId } from '../../utils'
import { insertCompletion, normalizeInstant } from './task-completions'
import type { TasksRepo } from './types'

const COLUMNS = 'id, household_id, assigned_member_id, title, description, category, recurrence, star_value, created_at, updated_at'

/** Columns create() and update() may write (id and created_at are handled apart). */
const WRITABLE = ['household_id', 'assigned_member_id', 'title', 'description', 'category', 'recurrence', 'star_value'] as const

const COMPLETION_COLUMNS = ['id', 'task_id', 'member_id', 'completed_at', 'stars_earned', 'created_at', 'updated_at'] as const

type JoinedRow = TaskRecord & { [K in (typeof COMPLETION_COLUMNS)[number] as `c_${K}`]: TaskCompletionRecord[K] | null }

function pick(input: object, keys: readonly string[]): [string[], (string | number | null)[]] {
  const cols: string[] = []
  const vals: (string | number | null)[] = []
  for (const k of keys) {
    const v = (input as Record<string, unknown>)[k]
    if (v === undefined) continue
    cols.push(k)
    vals.push(v as string | number | null)
  }
  return [cols, vals]
}

export function createTasksRepo(d: Driver): TasksRepo {
  const repo: TasksRepo = {
    get: (id) => d.get<TaskRecord>(`SELECT ${COLUMNS} FROM tasks WHERE id = ?`, [id]),

    async create(input) {
      const id = input.id ?? generateId()
      const [cols, vals] = pick(input, WRITABLE)
      // created_at / updated_at only when given; the schema defaults them.
      for (const k of ['created_at', 'updated_at'] as const) {
        const v = (input as Partial<TaskRecord>)[k]
        if (v !== undefined) {
          cols.push(k)
          vals.push(normalizeInstant(v, k))
        }
      }
      await d.run(
        `INSERT INTO tasks (id, ${cols.join(', ')}) VALUES (?, ${cols.map(() => '?').join(', ')})`,
        [id, ...vals]
      )
      emit('tasks')
      return (await repo.get(id))!
    },

    /** Undefined fields in the patch are left alone; null clears a nullable column. */
    async update(id, patch) {
      const [cols, vals] = pick(patch, WRITABLE)
      if (cols.length === 0) return repo.get(id)
      const { changes } = await d.run(`UPDATE tasks SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...vals, id])
      if (changes === 0) return null
      emit('tasks')
      return repo.get(id)
    },

    /**
     * Deleting a task keeps its completions: the schema's ON DELETE SET NULL
     * nulls task_id, so the stars they earned stay in the balances. Both
     * tables are emitted for that cascade.
     */
    async remove(id) {
      const { changes } = await d.run('DELETE FROM tasks WHERE id = ?', [id])
      if (changes === 0) return false
      emit('tasks')
      emit('task_completions')
      return true
    },

    list: (householdId) =>
      d.all<TaskRecord>(`SELECT ${COLUMNS} FROM tasks WHERE household_id = ? ORDER BY created_at DESC, id`, [householdId]),

    async listWithCompletions(householdId, opts) {
      const since = opts?.completionsSinceIso === undefined ? undefined : normalizeInstant(opts.completionsSinceIso, 'completionsSinceIso')
      const rows = await d.all<JoinedRow>(
        `SELECT ${COLUMNS.split(', ').map((c) => `t.${c}`).join(', ')},
                ${COMPLETION_COLUMNS.map((c) => `c.${c} AS c_${c}`).join(', ')}
           FROM tasks t
           LEFT JOIN task_completions c ON c.task_id = t.id${since === undefined ? '' : ' AND c.completed_at >= ?'}
          WHERE t.household_id = ?
          ORDER BY t.created_at DESC, t.id, c.completed_at DESC, c.id`,
        since === undefined ? [householdId] : [since, householdId]
      )
      const out: (TaskRecord & { completions: TaskCompletionRecord[] })[] = []
      let current: (typeof out)[number] | undefined
      for (const row of rows) {
        if (!current || current.id !== row.id) {
          const { id, household_id, assigned_member_id, title, description, category, recurrence, star_value, created_at, updated_at } = row
          current = { id, household_id, assigned_member_id, title, description, category, recurrence, star_value, created_at, updated_at, completions: [] }
          out.push(current)
        }
        if (row.c_id !== null) {
          current.completions.push({
            id: row.c_id,
            task_id: row.c_task_id,
            member_id: row.c_member_id!,
            completed_at: row.c_completed_at!,
            stars_earned: row.c_stars_earned!,
            created_at: row.c_created_at!,
            updated_at: row.c_updated_at!,
          })
        }
      }
      return out
    },

    complete: (async (taskId: string, memberId: string, opts?: { completedAt?: string; onceSinceIso?: string }) => {
      const row = await d.tx((t) => insertCompletion(t, taskId, memberId, opts))
      if (row) emit('task_completions')
      return row
    }) as TasksRepo['complete'],

    async uncomplete(taskId, memberId, sinceIso) {
      const since = normalizeInstant(sinceIso, 'sinceIso')
      const { changes } = await d.tx((t) =>
        t.run(
          `DELETE FROM task_completions WHERE id = (
             SELECT id FROM task_completions
              WHERE task_id = ? AND member_id = ? AND completed_at >= ?
              ORDER BY completed_at DESC, id DESC LIMIT 1)`,
          [taskId, memberId, since]
        )
      )
      if (changes === 0) return false
      emit('task_completions')
      return true
    },
  }
  return repo
}
