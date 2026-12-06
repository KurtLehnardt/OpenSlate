import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { getDb, getRepos } from '../lib/db/client'
import { ALL_TABLES, subscribe } from '../lib/db/bus'
import type { HouseholdRecord, MemberRecord } from '../lib/db/rows'
import { HOUSEHOLD_CONTEXT_TABLES } from '../hooks/useLocalInvalidation'
import { loadHouseholdSnapshot, setCurrentMemberId } from '../lib/household/current-member'
import { deviceTimeZone } from '../lib/wallclock'
import { logError } from '../lib/logger'

export type Member = MemberRecord
export type Household = HouseholdRecord

/**
 * Asked before the device switches to another member. Resolve false to keep
 * the current member (e.g. a parental PIN prompt that was cancelled or
 * failed). Called only for a real switch: never when `to` is already the
 * current member. lib/pin.ts is expected to supply one that prompts for the
 * PIN when `to.role === 'admin'` and a PIN is set.
 */
export type MemberSwitchGuard = (to: Member, from: Member | null) => boolean | Promise<boolean>

interface HouseholdContextType {
  household: Household | null
  /** Active members, sort_order asc. */
  members: Member[]
  /** The member using this device: kv current_member_id, else the first admin. */
  currentMember: Member | null
  isAdmin: boolean
  /**
   * The household's IANA timezone; every wall-clock string is in it. Pass it
   * explicitly to lib/wallclock helpers. The device zone before onboarding.
   */
  timezone: string
  loading: boolean
  /** Alias of `loading`, kept for existing screens. */
  isLoading: boolean
  refresh: () => Promise<void>
  /** Alias of `refresh`. */
  refetch: () => Promise<void>
  /**
   * Make `memberId` this device's current member (persisted in kv). Resolves
   * false when the id is not an active member or the switch guard refused.
   * Switching to the member who is already current is a no-op (no write).
   */
  setCurrentMember: (memberId: string) => Promise<boolean>
}

const noop = async () => {}
const HouseholdContext = createContext<HouseholdContextType>({
  household: null,
  members: [],
  currentMember: null,
  isAdmin: false,
  timezone: deviceTimeZone(),
  loading: true,
  isLoading: true,
  refresh: noop,
  refetch: noop,
  setCurrentMember: async () => false,
})

interface HouseholdProviderProps {
  children: React.ReactNode
  /** Optional hook point for the parental PIN; see MemberSwitchGuard. */
  canSwitchMember?: MemberSwitchGuard
}

export function HouseholdProvider({ children, canSwitchMember }: HouseholdProviderProps) {
  const [household, setHousehold] = useState<Household | null>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [currentMember, setCurrentMemberState] = useState<Member | null>(null)
  const [loading, setLoading] = useState(true)

  // Fetches can overlap (mount, bus events, post-save refresh). Only the most
  // recently started one may write state, otherwise a slower earlier read
  // lands last and rolls the UI back to older data.
  const requestId = useRef(0)

  const refresh = useCallback(async () => {
    const myRequest = ++requestId.current
    const isStale = () => myRequest !== requestId.current
    try {
      const [repos, d] = await Promise.all([getRepos(), getDb()])
      const snapshot = await loadHouseholdSnapshot(repos, d)
      if (isStale()) return
      setHousehold(snapshot.household)
      setMembers(snapshot.members)
      setCurrentMemberState(snapshot.currentMember)
    } catch (err) {
      if (!isStale()) logError('household', err)
    } finally {
      if (!isStale()) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // Refetch when households, members or kv change. The bus delivers one
  // flush synchronously; collect it and refetch once. refresh() only reads,
  // so this cannot loop.
  useEffect(() => {
    let scheduled = false
    let active = true
    const unsubscribe = subscribe((table) => {
      if (scheduled || (table !== ALL_TABLES && !HOUSEHOLD_CONTEXT_TABLES.includes(table))) return
      scheduled = true
      queueMicrotask(() => {
        scheduled = false
        if (active) void refresh()
      })
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [refresh])

  // Read through refs so setCurrentMember keeps one identity across renders.
  const latest = useRef({ members, currentMember, canSwitchMember })
  useEffect(() => {
    latest.current = { members, currentMember, canSwitchMember }
  }, [members, currentMember, canSwitchMember])

  const setCurrentMember = useCallback(async (memberId: string) => {
    const { members: list, currentMember: from, canSwitchMember: guard } = latest.current
    const to = list.find((m) => m.id === memberId)
    if (!to) return false
    if (from?.id !== to.id && guard && !(await guard(to, from))) return false
    try {
      // Writes (and emits 'kv') only when the stored id changes. That also
      // pins a defaulted current member, without a refetch when nothing moved.
      await setCurrentMemberId(await getDb(), to.id)
    } catch (err) {
      logError('household', err, { memberId })
      return false
    }
    return true
  }, [])

  const value = useMemo<HouseholdContextType>(
    () => ({
      household,
      members,
      currentMember,
      isAdmin: currentMember?.role === 'admin',
      timezone: household?.timezone ?? deviceTimeZone(),
      loading,
      isLoading: loading,
      refresh,
      refetch: refresh,
      setCurrentMember,
    }),
    [household, members, currentMember, loading, refresh, setCurrentMember]
  )

  return <HouseholdContext.Provider value={value}>{children}</HouseholdContext.Provider>
}

export const useHousehold = () => useContext(HouseholdContext)
