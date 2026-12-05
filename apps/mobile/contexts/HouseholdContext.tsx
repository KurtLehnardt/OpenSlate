import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { db } from '../lib/supabase'
import { useAuth } from './AuthContext'
import { logError } from '../lib/logger'
import type { Member as SharedMember, Household as SharedHousehold } from '@skylite/shared'

// Use shared types but allow for the context-specific subset of fields
export type Member = Pick<SharedMember, 'id' | 'name' | 'email' | 'role' | 'color' | 'avatar_url'>
export type Household = Pick<SharedHousehold, 'id' | 'name' | 'timezone' | 'location_zip' | 'location_name' | 'settings'>

interface HouseholdContextType {
  household: Household | null
  members: Member[]
  currentMember: Member | null
  isLoading: boolean
  /** Alias: both `refetch` and `refresh` work. */
  refetch: () => Promise<void>
  refresh: () => Promise<void>
}

const noop = async () => {}
const HouseholdContext = createContext<HouseholdContextType>({
  household: null,
  members: [],
  currentMember: null,
  isLoading: true,
  refetch: noop,
  refresh: noop,
})

export function HouseholdProvider({ children }: { children: React.ReactNode }) {
  const { user, isLoading: authLoading } = useAuth()
  const [household, setHousehold] = useState<Household | null>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [currentMember, setCurrentMember] = useState<Member | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  // Fetches can overlap (mount, realtime, post-save refresh). Only the most
  // recently started one may write state, otherwise a slower earlier response
  // lands last and rolls the UI back to older data.
  const requestId = useRef(0)

  const fetchHousehold = useCallback(async () => {
    const myRequest = ++requestId.current
    const isStale = () => myRequest !== requestId.current
    if (!user) {
      setHousehold(null)
      setMembers([])
      setCurrentMember(null)
      // Still loading while auth resolves; otherwise the redirect logic would
      // treat "auth not ready" as "user has no household".
      setIsLoading(authLoading)
      return
    }

    setIsLoading(true)
    try {
      // Get current member's household. `maybeSingle` because a freshly signed
      // up user legitimately has no member row yet — that is the signal that
      // onboarding is required, not an error.
      const { data: member, error: memberError } = await db
        .from('members')
        .select('id, name, email, role, color, avatar_url, household_id')
        .eq('user_id', user.id)
        .maybeSingle()

      if (memberError) throw memberError
      if (isStale()) return

      if (!member) {
        setCurrentMember(null)
        setHousehold(null)
        setMembers([])
        return
      }

      setCurrentMember(member)

      const [householdRes, membersRes] = await Promise.all([
        // Explicit column list, NOT `select('*')`.
        //
        // Migration 00037 revokes column-level SELECT on
        // parental_lock_pin_hash / parental_lock_pin_salt from `authenticated`,
        // so the PIN digest can no longer be read out of PostgREST by any
        // household member — including the child the lock exists to restrict.
        // Postgres expands `*` at parse time to every column, revoked ones
        // included, so a star select here would now fail the whole query with
        // 42501 and leave the app looking like the user has no household.
        //
        // Nothing on this screen ever used the digest: PIN checks go through
        // the verify_parental_pin RPC (components/ParentalLock.tsx).
        db
          .from('households')
          .select(
            // `is_premium` is omitted because @skylite/shared's generated
            // households row predates 00029 and does not declare it; nothing on
            // this screen reads it.
            'id, name, timezone, location_zip, location_name, sleep_start, sleep_end, settings, created_at, updated_at'
          )
          .eq('id', member.household_id)
          .maybeSingle(),
        db
          .from('members')
          .select('id, name, email, role, color, avatar_url')
          .eq('household_id', member.household_id),
      ])

      if (householdRes.error) throw householdRes.error
      if (membersRes.error) throw membersRes.error
      if (isStale()) return

      setHousehold(householdRes.data)
      setMembers(membersRes.data ?? [])
    } catch (err) {
      // The user may be offline, or RLS may have rejected the read. Either way
      // this used to be swallowed entirely, so failures looked identical to
      // "not in a household".
      if (!isStale()) logError('household', err, { userId: user.id })
    } finally {
      if (!isStale()) setIsLoading(false)
    }
  }, [user, authLoading])

  useEffect(() => {
    void fetchHousehold()
  }, [fetchHousehold])

  return (
    <HouseholdContext.Provider
      value={{
        household,
        members,
        currentMember,
        isLoading,
        refetch: fetchHousehold,
        refresh: fetchHousehold,
      }}
    >
      {children}
    </HouseholdContext.Provider>
  )
}

export const useHousehold = () => useContext(HouseholdContext)
