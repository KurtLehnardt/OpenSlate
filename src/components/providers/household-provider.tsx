'use client'
import { HouseholdContext } from '@/lib/hooks/use-household'
import type { Household, Member } from '@/types/database'

export function HouseholdProvider({
  household,
  currentMember,
  members,
  children,
}: {
  household: Household
  currentMember: Member
  members: Member[]
  children: React.ReactNode
}) {
  return (
    <HouseholdContext.Provider value={{ household, currentMember, members }}>
      {children}
    </HouseholdContext.Provider>
  )
}
