import type { MemberRecord } from '../db/rows'

export const ROLE_LABELS: Record<MemberRecord['role'], string> = {
  admin: 'Admin',
  member: 'Member',
  child: 'Child',
}

export interface MemberPickerItem {
  id: string
  name: string
  color: string
  initial: string
  role: MemberRecord['role']
  roleLabel: string
  isCurrent: boolean
}

/**
 * Rows for the "Switch profile" sheet: active members in list order
 * (soft-deleted ones dropped), the current one marked.
 */
export function memberPickerItems(
  members: readonly Pick<MemberRecord, 'id' | 'name' | 'color' | 'role' | 'deleted_at'>[],
  currentMemberId: string | null | undefined
): MemberPickerItem[] {
  return members
    .filter((m) => !m.deleted_at)
    .map((m) => {
      const name = m.name.trim()
      return {
        id: m.id,
        name,
        color: m.color || '#9CA3AF',
        initial: (name[0] ?? '?').toUpperCase(),
        role: m.role,
        roleLabel: ROLE_LABELS[m.role] ?? m.role,
        isCurrent: m.id === currentMemberId,
      }
    })
}
