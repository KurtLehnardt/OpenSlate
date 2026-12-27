/**
 * Pure helpers for assigning several members to an event or a task (schema
 * v4). No react-native import, so they stay unit-testable under plain node.
 */

export interface AssignableMember {
  id: string
  name: string
  color: string
  /** members.avatar_url as stored (#257), absent without one. */
  avatar_url?: string | null
}

/**
 * The picture of a member for a view model (#257), to be spread beside name and
 * colour: nothing at all for a member without one, so their objects are as they were.
 */
export function avatarOf(member: { avatar_url?: string | null }): { avatar_url?: string } {
  return member.avatar_url ? { avatar_url: member.avatar_url } : {}
}

/**
 * Tap on a member in a multi-select picker: removes a selected member, or
 * appends an unselected one. The first id stays the primary member (the
 * legacy single-member column), so a tap never reorders the others.
 */
export function toggleMemberId(selected: readonly string[], id: string): string[] {
  return selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]
}

/**
 * The member ids a record is assigned to: memberIds (v4) when present, else
 * the legacy single column, so data read before the repositories add
 * memberIds still filters correctly.
 */
export function assignedIds(record: { memberIds?: readonly string[] | null }, legacy: string | null | undefined): string[] {
  if (record.memberIds && record.memberIds.length > 0) return [...record.memberIds]
  return legacy ? [legacy] : []
}

/**
 * The ids a picker starts with when a form opens: assignedIds, minus members
 * that are no longer active (soft-deleted, or removed). A picker cannot show
 * them, so keeping them would make the user unable to see or untick them;
 * saving the form then drops them from the record.
 */
export function pickerInitialIds(
  record: { memberIds?: readonly string[] | null },
  legacy: string | null | undefined,
  active: readonly { id: string }[]
): string[] {
  const ok = new Set(active.map((m) => m.id))
  return assignedIds(record, legacy).filter((id) => ok.has(id))
}

/** The members behind `ids`, in that order; ids with no (or a removed) member are skipped. */
export function membersFor<M extends { id: string }>(ids: readonly string[], members: readonly M[]): M[] {
  const byId = new Map(members.map((m) => [m.id, m]))
  return ids.flatMap((id) => {
    const m = byId.get(id)
    return m ? [m] : []
  })
}

/** "Ann", "Ann and Bo", "Ann, Bo and Cy"; empty for nobody. */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** Accessibility label for an assignee list: "Assigned to Ann and Bo" or "Unassigned". */
export function assigneesLabel(names: readonly string[]): string {
  return names.length === 0 ? 'Unassigned' : `Assigned to ${joinNames(names)}`
}

/**
 * The avatars a compact card shows: up to `max` members, plus how many more
 * there are (shown as "+N").
 */
export function visibleAvatars<M>(members: readonly M[], max = 3): { shown: M[]; extra: number } {
  if (members.length <= max) return { shown: [...members], extra: 0 }
  // Keep room for the "+N" badge: show max - 1 avatars when trimming.
  const shown = members.slice(0, Math.max(1, max - 1))
  return { shown, extra: members.length - shown.length }
}
