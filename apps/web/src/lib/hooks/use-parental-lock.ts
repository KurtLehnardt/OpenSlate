'use client'

import { useContext } from 'react'
import { ParentalLockContext } from '@/components/providers/parental-lock-provider'

export function useParentalLock() {
  const ctx = useContext(ParentalLockContext)
  if (!ctx) {
    throw new Error('useParentalLock must be used within ParentalLockProvider')
  }
  return ctx
}
