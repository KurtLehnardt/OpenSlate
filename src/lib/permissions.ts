import type { MemberRole } from '@/types/database'

export type PermissionAction =
  | 'create_event'
  | 'edit_event'
  | 'delete_event'
  | 'create_task'
  | 'edit_task'
  | 'delete_task'
  | 'complete_task'
  | 'manage_members'
  | 'manage_settings'
  | 'create_list'
  | 'edit_list'

const PERMISSION_MATRIX: Record<MemberRole, Set<PermissionAction>> = {
  admin: new Set([
    'create_event',
    'edit_event',
    'delete_event',
    'create_task',
    'edit_task',
    'delete_task',
    'complete_task',
    'manage_members',
    'manage_settings',
    'create_list',
    'edit_list',
  ]),
  member: new Set([
    'create_event',
    'edit_event',
    'delete_event',
    'create_task',
    'edit_task',
    'delete_task',
    'complete_task',
    'create_list',
    'edit_list',
  ]),
  child: new Set([
    'complete_task',
  ]),
}

export function canPerformAction(role: MemberRole, action: string): boolean {
  const permissions = PERMISSION_MATRIX[role]
  if (!permissions) return false
  return permissions.has(action as PermissionAction)
}
