'use client'
import { createContext, useContext } from 'react'
import type { Household, Member } from '@/types/database'

export interface HouseholdContextType {
  household: Household
  currentMember: Member
  members: Member[]
  allHouseholds: Household[]
}

export const HouseholdContext = createContext<HouseholdContextType | null>(null)

export function useHousehold() {
  const ctx = useContext(HouseholdContext)
  if (!ctx) throw new Error('useHousehold must be used within HouseholdProvider')
  return ctx
}
