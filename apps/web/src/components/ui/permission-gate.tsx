'use client'

import { usePermissions } from '@/lib/hooks/use-permissions'
import type { ReactNode } from 'react'

interface PermissionGateProps {
  action: string
  fallback?: ReactNode
  children: ReactNode
}

/**
 * Renders children only if current user has the specified permission.
 * Otherwise renders fallback (default: null).
 */
export function PermissionGate({ action, fallback = null, children }: PermissionGateProps) {
  const { can } = usePermissions()

  if (!can(action)) {
    return <>{fallback}</>
  }

  return <>{children}</>
}
