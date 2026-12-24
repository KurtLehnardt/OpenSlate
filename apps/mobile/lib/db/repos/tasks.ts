import type { Driver } from '../driver'
import { emit } from '../bus'
import type { TaskCompletionRecord, TaskRecord } from '../rows'
import { generateId } from '../../utils'
import { insertCompletion, normalizeInstant } from './task-completions'
import { queryMemberBalance } from '../queries/balances'
import {
  TASK_ASSIGNEES as A,
  assignedMembersSql,
  decodeAssigned,
  hasMemberSql,
  memberSetFromInput,
  normaliseMemberIds,
  reconcileLegacy,
  writeMembers,
} from './assignees'
import type { TaskWithMembers, TasksRepo } from './types'

const TASK_COLUMNS = [
  'id', 'household_id', 'assigned_member_id', 'title', 'description', 'category', 'recurrence', 'star_value',
  'created_at', 'updated_at', 'time_block', 'due_date', 'due_time', 'end_date', 'repeat_mode', 'repeat_every_days', 'schedule_from',
] as const
const COLUMNS = TASK_COLUMNS.join(', ')

/** Columns create() and update() may write (id and created_at are handled apart). */
const WRITABLE = [
  'household_id', 'assigned_member_id', 'title', 'description', 'category', 'recurrence', 'star_value',
  'time_block', 'due_date', 'due_time', 'end_date', 'repeat_mode', 'repeat_every_days', 'schedule_from',
] as const

const COMPLETION_COLUMNS = ['id', 'task_id', 'member_id', 'completed_at', 'stars_earned', 'created_at', 'updated_at', 'completed_by', 'status'] as const

/**
 * Newest 'done' completion of each member since the task's schedule started
 * (schema v9), as a JSON object {memberId: completed_at}; skips never count,
 * and neither do completions before `schedule_from` (a task given a date or
 * a repeat starts fresh). Alias `t`; evaluated once per task.
 */
const LAST_DONE_BY = `(SELECT json_group_object(d.member_id, d.at) FROM (
    SELECT x.member_id AS member_id, max(x.completed_at) AS at FROM task_completions x
     WHERE x.task_id = t.id AND x.status = 'done' AND (t.schedule_from IS NULL OR x.completed_at >= t.schedule_from)
     GROUP BY x.member_id) d) AS last_done_by`

/**
 * What the schedule of a task is made of, to tell when an edit starts a new
 * one: the date, the repeat (mode, count and recurrence, 'none' and '' being
 * no repeat) and the type (a chore or a routine, not which block).
 */
function scheduleKey(r: { due_date: string | null; recurrence: string | null; repeat_mode: string; repeat_every_days: number | null; time_block: string | null }): string {
  const rec = r.recurrence?.trim()
  return JSON.stringify([r.due_date, !rec || rec === 'none' ? null : rec, r.repeat_mode, r.repeat_every_days, r.time_block !== null])
}

function parseLastDoneBy(json: string | null): Record<string, string> {
  if (!json) return {}
  try {
    const v: unknown = JSON.parse(json)
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, string>) : {}
  } catch {
    return {}
  }
}

/** The task's members as JSON (assignedMembersSql); the alias must be `t`. */
const ASSIGNED = `${assignedMembersSql(A, 't')} AS assigned`

/** Member filter (two placeholders: the member id twice); legacy-only rows match too. */
const MEMBER_FILTER = ` AND ${hasMemberSql(A, 't')}`

type WithAssigned = TaskRecord & { assigned: string | null }

function withMembers(row: WithAssigned): TaskWithMembers {
  const { assigned, ...task } = row
  return { ...task, memberIds: decodeAssigned(assigned, task.assigned_member_id).map((m) => m.id) }
}

type TaskRow = WithAssigned & { last_done_by: string | null }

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
    async get(id) {
      const row = await d.get<WithAssigned>(`SELECT ${COLUMNS}, ${ASSIGNED} FROM tasks t WHERE id = ?`, [id])
      return row ? withMembers(row) : null
    },

    async create(input) {
      const id = input.id ?? generateId()
      if (input.memberIds != null) normaliseMemberIds(input.memberIds)
      const members = memberSetFromInput(input, input.assigned_member_id, undefined)
      // The legacy column is written in the INSERT itself (the primary
      // member), so writeMembers only adds join rows: no extra 'U' is logged
      // and a caller-supplied updated_at is kept.
      const [cols, vals] = pick(
        members === undefined ? input : { ...input, assigned_member_id: members[0] ?? null },
        WRITABLE
      )
      // created_at / updated_at only when given; the schema defaults them.
      for (const k of ['created_at', 'updated_at'] as const) {
        const v = (input as Partial<TaskRecord>)[k]
        if (v !== undefined) {
          cols.push(k)
          vals.push(normalizeInstant(v, k))
        }
      }
      await d.tx(async (t) => {
        await t.run(
          `INSERT INTO tasks (id, ${cols.join(', ')}) VALUES (?, ${cols.map(() => '?').join(', ')})`,
          [id, ...vals]
        )
        if (members !== undefined && members.length > 0) await writeMembers(t, A, id, members)
      })
      emit('tasks')
      if (members !== undefined && members.length > 0) emit('task_members')
      return (await repo.get(id))!
    },

    /**
     * Undefined fields in the patch are left alone; null clears a nullable
     * column. memberIds / assigned_member_id follow the rules on TasksRepo.
     */
    async update(id, patch) {
      if (patch.memberIds != null) normaliseMemberIds(patch.memberIds)
      const touchesMembers = patch.memberIds != null || patch.assigned_member_id !== undefined
      const [cols, vals] = pick(patch, WRITABLE.filter((k) => k !== 'assigned_member_id'))
      if (cols.length === 0 && !touchesMembers) return repo.get(id)
      const outcome = await d.tx(async (t) => {
        const current = await t.get<TaskRecord>('SELECT * FROM tasks WHERE id = ?', [id])
        if (!current) return null
        // A changed date, repeat or type starts a new schedule: what was done
        // before no longer counts as "done" for it (schedule_from). Design
        // trade-off: schedule_from is the instant of the edit, so a completion
        // made earlier the same day, before the edit, no longer counts either
        // and the task shows as due again today.
        if (cols.length > 0 && patch.schedule_from === undefined) {
          const next = { ...current } as Record<string, unknown>
          cols.forEach((c, i) => (next[c] = vals[i]))
          if (scheduleKey(next as unknown as typeof current) !== scheduleKey(current)) {
            cols.push('schedule_from')
            vals.push(normalizeInstant(new Date().toISOString(), 'schedule_from'))
          }
        }
        if (cols.length > 0) {
          await t.run(`UPDATE tasks SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...vals, id])
        }
        const members = touchesMembers ? memberSetFromInput(patch, patch.assigned_member_id, current.assigned_member_id) : undefined
        // No new set: persist the read-side reconciliation (see assignees.ts).
        const membersChanged =
          members !== undefined ? await writeMembers(t, A, id, members) : await reconcileLegacy(t, A, id)
        return { rowChanged: cols.length > 0, membersChanged }
      })
      if (!outcome) return null
      if (outcome.rowChanged || outcome.membersChanged) emit('tasks')
      if (outcome.membersChanged) emit('task_members')
      return repo.get(id)
    },

    async setMembers(id, memberIds) {
      const ids = normaliseMemberIds(memberIds)
      const changed = await d.tx(async (t) => {
        if (!(await t.get('SELECT 1 FROM tasks WHERE id = ?', [id]))) return null
        return writeMembers(t, A, id, ids)
      })
      if (changed === null) return null
      if (changed) {
        emit('tasks')
        emit('task_members')
      }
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
      emit('task_members') // member rows cascade with the task
      return true
    },

    async lastDoneBy(id) {
      const row = await d.get<{ last_done_by: string | null }>(`SELECT ${LAST_DONE_BY} FROM tasks t WHERE t.id = ?`, [id])
      return parseLastDoneBy(row?.last_done_by ?? null)
    },

    async list(householdId, opts) {
      const memberId = opts?.memberId
      const rows = await d.all<WithAssigned>(
        `SELECT ${COLUMNS}, ${ASSIGNED} FROM tasks t WHERE household_id = ?${memberId === undefined ? '' : MEMBER_FILTER}
          ORDER BY created_at DESC, id`,
        memberId === undefined ? [householdId] : [householdId, memberId, memberId]
      )
      return rows.map(withMembers)
    },

    async listWithCompletions(householdId, opts) {
      const since = opts?.completionsSinceIso === undefined ? undefined : normalizeInstant(opts.completionsSinceIso, 'completionsSinceIso')
      const memberId = opts?.memberId
      const taskParams: string[] = [householdId]
      if (memberId !== undefined) taskParams.push(memberId, memberId)
      // Two queries, not one join: the per-task subqueries (members, last
      // done) run once per task instead of once per joined completion row.
      // One transaction, so a completion landing between them cannot show in
      // one list and not the other.
      const { rows, byTask } = await d.tx(async (t) => {
        const rows = await t.all<TaskRow>(
          `SELECT ${TASK_COLUMNS.map((c) => `t.${c}`).join(', ')}, ${ASSIGNED}, ${LAST_DONE_BY}
             FROM tasks t
            WHERE t.household_id = ?${memberId === undefined ? '' : MEMBER_FILTER}
            ORDER BY t.created_at DESC, t.id`,
          taskParams
        )
        const byTask = new Map<string, TaskCompletionRecord[]>()
        if (rows.length > 0) {
          const completions = await t.all<TaskCompletionRecord>(
            `SELECT ${COMPLETION_COLUMNS.map((c) => `c.${c}`).join(', ')}
               FROM task_completions c
              WHERE c.task_id IN (SELECT t.id FROM tasks t WHERE t.household_id = ?${memberId === undefined ? '' : MEMBER_FILTER})
                ${since === undefined ? '' : 'AND c.completed_at >= ?'}
              ORDER BY c.completed_at DESC, c.id`,
            since === undefined ? taskParams : [...taskParams, since]
          )
          for (const c of completions) {
            const list = byTask.get(c.task_id!)
            if (list) list.push({ ...c, status: c.status ?? 'done' })
            else byTask.set(c.task_id!, [{ ...c, status: c.status ?? 'done' }])
          }
        }
        return { rows, byTask }
      })
      return rows.map((row) => {
        const { last_done_by, ...task } = row
        const lastDoneBy = parseLastDoneBy(last_done_by)
        const times = Object.values(lastDoneBy)
        return {
          ...withMembers(task),
          completions: byTask.get(row.id) ?? [],
          lastDoneBy,
          lastDoneAt: times.length > 0 ? times.reduce((a, b) => (b > a ? b : a)) : null,
        }
      })
    },

    complete: (async (
      taskId: string,
      memberId: string,
      opts?: { completedAt?: string; onceSinceIso?: string; completedBy?: string | null }
    ) => {
      const row = await d.tx((t) => insertCompletion(t, taskId, memberId, opts))
      if (row) emit('task_completions')
      return row
    }) as TasksRepo['complete'],

    async skip(taskId, memberId, opts) {
      const row = await d.tx((t) =>
        insertCompletion(t, taskId, memberId, {
          completedAt: opts.skippedAt,
          onceSinceIso: opts.onceSinceIso,
          completedBy: opts.completedBy,
          status: 'skipped',
        })
      )
      if (row) emit('task_completions')
      return row
    },

    async unskip(taskId, memberId, sinceIso) {
      const since = normalizeInstant(sinceIso, 'sinceIso')
      const { changes } = await d.run(
        `DELETE FROM task_completions WHERE task_id = ? AND member_id = ? AND status = 'skipped' AND completed_at >= ?`,
        [taskId, memberId, since]
      )
      if (changes === 0) return false
      emit('task_completions')
      return true
    },

    async undoCompletion(completionId) {
      const outcome = await d.tx(async (t) => {
        const row = await t.get<{ member_id: string; stars_earned: number }>(
          `SELECT member_id, stars_earned FROM task_completions WHERE id = ? AND status = 'done'`,
          [completionId]
        )
        if (!row) return 'gone' as const
        // Pending redemptions count as spent: a star reserved for a reward cannot be taken back.
        const { balance } = await queryMemberBalance(t, row.member_id)
        if (balance - row.stars_earned < 0) return 'spent' as const
        const { changes } = await t.run(`DELETE FROM task_completions WHERE id = ? AND status = 'done'`, [completionId])
        return changes > 0 ? ('removed' as const) : ('gone' as const)
      })
      if (outcome === 'removed') emit('task_completions')
      return outcome
    },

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
