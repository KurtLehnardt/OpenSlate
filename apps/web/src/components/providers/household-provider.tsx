'use client'
import { HouseholdContext } from '@/lib/hooks/use-household'
import type { PublicHousehold, Member } from '@/types/database'

export function HouseholdProvider({
  household,
  currentMember,
  members,
  allHouseholds = [],
  children,
}: {
  household: PublicHousehold
  currentMember: Member
  members: Member[]
  allHouseholds?: PublicHousehold[]
  children: React.ReactNode
}) {
  return (
    <HouseholdContext.Provider value={{ household, currentMember, members, allHouseholds }}>
      {children}
    </HouseholdContext.Provider>
  )
}
