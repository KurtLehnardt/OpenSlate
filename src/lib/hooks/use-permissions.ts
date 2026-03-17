'use client'

import { useHousehold } from '@/lib/hooks/use-household'
import { canPerformAction } from '@/lib/permissions'
import type { MemberRole } from '@/types/database'

export function usePermissions() {
  const { currentMember } = useHousehold()

  return {
    role: currentMember.role as MemberRole,
    can: (action: string) => canPerformAction(currentMember.role, action),
  }
}
