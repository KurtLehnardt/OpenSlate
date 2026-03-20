import React, { createContext, useContext, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from './AuthContext'

export type MemberRole = 'admin' | 'member' | 'child'

export interface Member {
  id: string
  household_id: string
  user_id: string | null
  name: string
  email: string | null
  role: MemberRole
  color: string
  avatar_url: string | null
  created_at: string
  updated_at: string
}

export interface Household {
  id: string
  name: string
  timezone: string
  settings: Record<string, unknown>
}

interface HouseholdContextType {
  household: Household | null
  members: Member[]
  currentMember: Member | null
  loading: boolean
  refresh: () => Promise<void>
}

const HouseholdContext = createContext<HouseholdContextType>({
  household: null,
  members: [],
  currentMember: null,
  loading: true,
  refresh: async () => {},
})

export function HouseholdProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth()
  const [household, setHousehold] = useState<Household | null>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [currentMember, setCurrentMember] = useState<Member | null>(null)
  const [loading, setLoading] = useState(true)

  const refresh = async () => {
    if (!user) {
      setHousehold(null)
      setMembers([])
      setCurrentMember(null)
      setLoading(false)
      return
    }

    // Find member record for current user
    const { data: memberData } = await supabase
      .from('members')
      .select('*')
      .eq('user_id', user.id)
      .limit(1)
      .single()

    if (!memberData) {
      setLoading(false)
      return
    }

    setCurrentMember(memberData)

    // Fetch household
    const { data: householdData } = await supabase
      .from('households')
      .select('id, name, timezone, settings')
      .eq('id', memberData.household_id)
      .single()

    if (householdData) {
      setHousehold(householdData as Household)
    }

    // Fetch all members
    const { data: allMembers } = await supabase
      .from('members')
      .select('*')
      .eq('household_id', memberData.household_id)
      .order('name')

    setMembers(allMembers ?? [])
    setLoading(false)
  }

  useEffect(() => {
    refresh()
  }, [user])

  return (
    <HouseholdContext.Provider
      value={{ household, members, currentMember, loading, refresh }}
    >
      {children}
    </HouseholdContext.Provider>
  )
}

export function useHousehold() {
  return useContext(HouseholdContext)
}
