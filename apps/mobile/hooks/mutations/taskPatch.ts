import type { Patch, TaskWithMembers } from '../../lib/db/repos/types'

export interface TaskFormFields {
  title?: string
  description?: string
  category?: string
  assigned_member_id?: string
  /** Every member (schema v4), primary first; [] or undefined when present clears the set. */
  memberIds?: string[]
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
  return patch
}
