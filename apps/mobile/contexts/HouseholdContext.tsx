import React, { createContext, useContext, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from './AuthContext'

interface Member {
  id: string
  name: string
  email: string | null
  role: string
  color: string | null
  avatar_url: string | null
}

interface Household {
  id: string
  name: string
  timezone: string
  location_zip: string | null
  location_name: string | null
  settings: Record<string, any> | null
}

interface HouseholdContextType {
  household: Household | null
  members: Member[]
  currentMember: Member | null
  isLoading: boolean
  refetch: () => Promise<void>
}

const HouseholdContext = createContext<HouseholdContextType>({
  household: null,
  members: [],
  currentMember: null,
  isLoading: true,
  refetch: async () => {},
})

export function HouseholdProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth()
  const [household, setHousehold] = useState<Household | null>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [currentMember, setCurrentMember] = useState<Member | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  const fetchHousehold = async () => {
    if (!user) {
      setHousehold(null)
      setMembers([])
      setCurrentMember(null)
      setIsLoading(false)
      return
    }

    try {
      // Get current member's household
      const { data: member } = await supabase
        .from('members')
        .select('id, name, email, role, color, avatar_url, household_id')
        .eq('user_id', user.id)
        .is('deleted_at', null)
        .single()

      if (!member) {
        setIsLoading(false)
        return
      }

      setCurrentMember(member)

      // Get household
      const { data: hh } = await supabase
        .from('households')
        .select('*')
        .eq('id', member.household_id)
        .single()

      setHousehold(hh)

      // Get all members
      const { data: allMembers } = await supabase
        .from('members')
        .select('id, name, email, role, color, avatar_url')
        .eq('household_id', member.household_id)
        .is('deleted_at', null)

      setMembers(allMembers || [])
    } catch (err) {
      console.error('Failed to fetch household:', err)
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    fetchHousehold()
  }, [user])

  return (
    <HouseholdContext.Provider
      value={{
        household,
        members,
        currentMember,
        isLoading,
        refetch: fetchHousehold,
      }}
    >
      {children}
    </HouseholdContext.Provider>
  )
}

export const useHousehold = () => useContext(HouseholdContext)
