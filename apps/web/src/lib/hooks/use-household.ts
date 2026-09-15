'use client'
import { createContext, useContext } from 'react'
import type { PublicHousehold, Member } from '@/types/database'

export interface HouseholdContextType {
  household: PublicHousehold
  currentMember: Member
  members: Member[]
  allHouseholds: PublicHousehold[]
}

export const HouseholdContext = createContext<HouseholdContextType | null>(null)

export function useHousehold() {
  const ctx = useContext(HouseholdContext)
  if (!ctx) throw new Error('useHousehold must be used within HouseholdProvider')
  return ctx
}
