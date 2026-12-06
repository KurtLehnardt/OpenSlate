import type { Patch } from '../../lib/db/repos/types'
import type { TaskRecord } from '../../lib/db/rows'

export interface TaskFormFields {
  title?: string
  description?: string
  category?: string
  assigned_member_id?: string
  star_value?: number
  recurrence?: string
}

const CLEARABLE = ['description', 'category', 'assigned_member_id', 'recurrence'] as const

/**
 * The repo patch for an edit. The task form sends `undefined` for a field the
 * user emptied (the old JSON queue dropped those, so clearing never saved): a
 * key that is present but undefined means "clear it" (null), an absent key
 * means "leave it alone". title and star_value are never cleared.
 */
export function buildTaskPatch(updates: TaskFormFields): Patch<TaskRecord> {
  const patch: Patch<TaskRecord> = {}
  if (updates.title !== undefined) patch.title = updates.title
  if (updates.star_value !== undefined) patch.star_value = updates.star_value
  for (const key of CLEARABLE) {
    if (key in updates) patch[key] = updates[key] ?? null
  }
  return patch
}
