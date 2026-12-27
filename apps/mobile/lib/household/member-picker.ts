import type { MemberRecord } from '../db/rows'
import { memberInitial } from '../member-avatar'
import { avatarOf } from '../member-assign'

export const ROLE_LABELS: Record<MemberRecord['role'], string> = {
  admin: 'Admin',
  member: 'Member',
  child: 'Child',
}

export interface MemberPickerItem {
  /** members.avatar_url as stored (#257), absent without one. */
  avatar_url?: string | null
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
 * (soft-deleted ones dropped), the current one marked. A member with no stored
 * color gets `fallbackColor` (callers pass a theme token such as textTertiary).
 */
export function memberPickerItems(
  members: readonly (Pick<MemberRecord, 'id' | 'name' | 'color' | 'role' | 'deleted_at'> & { avatar_url?: string | null })[],
  currentMemberId: string | null | undefined,
  fallbackColor: string
): MemberPickerItem[] {
  return members
    .filter((m) => !m.deleted_at)
    .map((m) => {
      const name = m.name.trim()
      return {
        id: m.id,
        name,
        color: m.color || fallbackColor,
        ...avatarOf(m),
        initial: memberInitial(name),
        role: m.role,
        roleLabel: ROLE_LABELS[m.role] ?? m.role,
        isCurrent: m.id === currentMemberId,
      }
    })
}
