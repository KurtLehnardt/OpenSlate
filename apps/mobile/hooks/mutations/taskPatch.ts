import type { Patch, TaskWithMembers } from '../../lib/db/repos/types'
import type { TaskScheduleFields } from '../../lib/db/rows'

export interface TaskFormFields {
  title?: string
  description?: string
  category?: string
  assigned_member_id?: string
  /** Every member (schema v4), primary first; [] or undefined when present clears the set. */
  memberIds?: string[]
  star_value?: number
  recurrence?: string
  /** The picture (schema v13): one emoji; undefined when present clears it. */
  icon?: string
  /**
   * The schema v9 schedule (lib/task-form-schedule.ts scheduleFields). Sent
   * whole by the form: null clears a column, an absent key leaves it alone.
   */
  schedule?: TaskScheduleFields
}

const SCHEDULE_KEYS = ['time_block', 'due_date', 'due_time', 'end_date', 'repeat_mode', 'repeat_every_days'] as const

const CLEARABLE = ['description', 'category', 'assigned_member_id', 'recurrence', 'icon'] as const

/**
 * The repo patch for an edit. The task form sends `undefined` for a field the
 * user emptied (the old JSON queue dropped those, so clearing never saved): a
 * key that is present but undefined means "clear it" (null), an absent key
 * means "leave it alone". title and star_value are never cleared.
 */
export function buildTaskPatch(updates: TaskFormFields): Patch<TaskWithMembers> {
  const patch: Patch<TaskWithMembers> = {}
  if (updates.title !== undefined) patch.title = updates.title
  if (updates.star_value !== undefined) patch.star_value = updates.star_value
  for (const key of CLEARABLE) {
    if (key in updates) patch[key] = updates[key] ?? null
  }
  // The member set wins over assigned_member_id in the repo (it derives the
  // legacy column from memberIds[0]).
  if ('memberIds' in updates) patch.memberIds = updates.memberIds ?? []
  if (updates.schedule) {
    const target = patch as Record<string, unknown>
    for (const key of SCHEDULE_KEYS) if (updates.schedule[key] !== undefined) target[key] = updates.schedule[key]
  }
  return patch
}
