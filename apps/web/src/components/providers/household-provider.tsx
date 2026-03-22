'use client'
import { HouseholdContext } from '@/lib/hooks/use-household'
import type { Household, Member } from '@/types/database'

export function HouseholdProvider({
  household,
  currentMember,
  members,
  allHouseholds = [],
  children,
}: {
  household: Household
  currentMember: Member
  members: Member[]
  allHouseholds?: Household[]
  children: React.ReactNode
}) {
  return (
    <HouseholdContext.Provider value={{ household, currentMember, members, allHouseholds }}>
      {children}
    </HouseholdContext.Provider>
  )
}
