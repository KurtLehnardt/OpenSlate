import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Platform } from 'react-native'
import { useQueryClient } from '@tanstack/react-query'
import { getDb, getRepos } from '../lib/db/client'
import { mark, markError } from '../lib/startup/trace'
import { ALL_TABLES, subscribe } from '../lib/db/bus'
import type { HouseholdRecord, MemberRecord } from '../lib/db/rows'
import { HOUSEHOLD_CONTEXT_TABLES } from '../hooks/useLocalInvalidation'
import { TODAY_DEVICE_KEY } from '../hooks/useTodaySettings'
import {
  createMemberSwitcher,
  loadHouseholdSnapshot,
  sameVersion,
  sameVersions,
  setCurrentMemberId,
  type MemberSwitchGuard as SwitchGuard,
} from '../lib/household/current-member'
import { isPadDevice } from '../lib/is-pad'
import { sameTodayDevice, startsOnToday, WITHOUT_TODAY, type TodayDevice } from '../lib/today/settings'
import { todayDeviceAtStart } from '../lib/today/store'
import { deviceTimeZone } from '../lib/wallclock'
import { logError } from '../lib/logger'

export type Member = MemberRecord
export type Household = HouseholdRecord

/**
 * Asked before the device switches to another member. Resolve false to keep
 * the current member; a guard that throws counts as false. Called only for a
 * real switch: never when `to` is already the current member. The app
 * installs none: switching profiles never asks for the parental PIN (issue
 * #96); the PIN guards admin areas and actions only (lib/pin-guard.ts).
 */
export type MemberSwitchGuard = SwitchGuard

interface HouseholdContextType {
  household: Household | null
  /** Active members, sort_order asc. */
  members: Member[]
  /** The member using this device: kv current_member_id, else the first member. */
  currentMember: Member | null
  /**
   * A profile has been chosen on this device before (kv current_member_id is
   * set). The start-up picker shows only when this is false and there are
   * several members (lib/household/current-member.ts needsMemberPicker).
   */
  memberChosen: boolean
  /**
   * currentMember is the stored profile (kv current_member_id), not the
   * first-member fallback. Record currentMember as an actor (completed_by)
   * only when this is true.
   */
  currentMemberStored: boolean
  /**
   * The household's IANA timezone; every wall-clock string is in it. Pass it
   * explicitly to lib/wallclock helpers. The device zone before onboarding.
   */
  timezone: string
  /**
   * kv onboarding_complete is set. The first-run gate (lib/shell/route.ts)
   * sends the app to the wizard until a household exists AND this is true.
   */
  onboardingComplete: boolean
  /**
   * The app opens on Today, not on the calendar (lib/today/settings.ts). Known together with the household, so that the
   * first screen is the right one. Only a start asks for it: the first redirect and the end of the wizard.
   */
  startOnToday: boolean
  loading: boolean
  /** Alias of `loading`, kept for existing screens. */
  isLoading: boolean
  /**
   * Set when the local database could not be opened, migrated or read. Do
   * not treat `household === null` as "fresh install" while this is set:
   * creating a household then would fail on the singleton constraint.
   */
  error: Error | null
  refresh: () => Promise<void>
  /** Alias of `refresh`. */
  refetch: () => Promise<void>
  /** Try again after `error` (re-opens the database; getDb() does not cache a failure). */
  retry: () => Promise<void>
  /**
   * Make `memberId` this device's current member (persisted in kv). Resolves
   * false when the id is not an active member, the switch guard refused or
   * threw, or another switch is still in progress. When it resolves true the
   * context already shows the new member. Switching to the member who is
   * already current writes nothing.
   */
  setCurrentMember: (memberId: string) => Promise<boolean>
}

const noop = async () => {}
const HouseholdContext = createContext<HouseholdContextType>({
  household: null,
  members: [],
  currentMember: null,
  timezone: deviceTimeZone(),
  onboardingComplete: false,
  startOnToday: false,
  memberChosen: false,
  currentMemberStored: false,
  loading: true,
  isLoading: true,
  error: null,
  refresh: noop,
  refetch: noop,
  retry: noop,
  setCurrentMember: async () => false,
})

interface HouseholdProviderProps {
  children: React.ReactNode
  /**
   * Optional switch guard. The app installs none: switching profiles never
   * asks for the parental PIN (issue #96); the PIN guards admin areas only.
   */
  canSwitchMember?: MemberSwitchGuard
}

const toError = (err: unknown) => (err instanceof Error ? err : new Error(String(err)))

export function HouseholdProvider({ children, canSwitchMember }: HouseholdProviderProps) {
  const [household, setHousehold] = useState<Household | null>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [currentMember, setCurrentMemberState] = useState<Member | null>(null)
  const [onboardingComplete, setOnboardingComplete] = useState(false)
  const [startOnToday, setStartOnToday] = useState(false)
  const [memberChosen, setMemberChosen] = useState(false)
  const [currentMemberStored, setCurrentMemberStored] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<Error | null>(null)

  // Fetches can overlap (mount, bus events, post-save refresh). Only the most
  // recently started one may write state, otherwise a slower earlier read
  // lands last and rolls the UI back to older data.
  const requestId = useRef(0)
  const failing = useRef(false)

  const queryClient = useQueryClient()
  const refresh = useCallback(async () => {
    const myRequest = ++requestId.current
    const isStale = () => myRequest !== requestId.current
    try {
      const [repos, d] = await Promise.all([getRepos(), getDb()])
      const [snapshot, today] = await Promise.all([loadHouseholdSnapshot(repos, d), todayDeviceAtStart(d, { isPad: isPadDevice(), os: Platform.OS })])
      if (myRequest === 1) mark('household:loaded')
      if (isStale()) return
      // Until the tabs read it themselves: their first frame then has the Today tab in its place. On an iPhone they never
      // do (useTodaySettings), so what cannot be read at the start counts as not chosen there.
      const known = queryClient.getQueryCache().find<TodayDevice>({ queryKey: TODAY_DEVICE_KEY })
      const next = today ?? (isPadDevice() || known?.state.data ? null : WITHOUT_TODAY)
      if (next && !known?.isActive() && !sameTodayDevice(known?.state.data, next)) queryClient.setQueryData(TODAY_DEVICE_KEY, next)
      // Keep the previous objects when nothing changed (same ids and
      // updated_at), so an unrelated kv emit does not re-render the tree.
      setHousehold((prev) => (sameVersion(prev, snapshot.household) ? prev : snapshot.household))
      setMembers((prev) => (sameVersions(prev, snapshot.members) ? prev : snapshot.members))
      setCurrentMemberState((prev) => (sameVersion(prev, snapshot.currentMember) ? prev : snapshot.currentMember))
      setOnboardingComplete(snapshot.onboardingComplete)
      setStartOnToday(startsOnToday(today ?? WITHOUT_TODAY))
      setMemberChosen(snapshot.memberChosen)
      setCurrentMemberStored(snapshot.currentMemberStored)
      failing.current = false
      setError(null)
    } catch (err) {
      if (myRequest === 1) markError('household:load', err)
      if (isStale()) return
      // Log once per failure streak: a broken database fails every bus-driven
      // refetch, and the stale data stays on screen meanwhile.
      if (!failing.current) logError('household', err)
      failing.current = true
      setError(toError(err))
    } finally {
      if (!isStale()) setLoading(false)
    }
  }, [queryClient])

  const retry = useCallback(async () => {
    setLoading(true)
    // What failed along with it, such as the stored text size (#255), is read again too.
    void queryClient.refetchQueries({ predicate: (query) => query.state.status === 'error' })
    await refresh()
  }, [refresh, queryClient])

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

  // The switcher reads the latest state and guard through this ref, so
  // setCurrentMember keeps one identity (and one in-flight flag) for the
  // provider's lifetime.
  const latest = useRef({ members, currentMember, canSwitchMember })
  useEffect(() => {
    latest.current = { members, currentMember, canSwitchMember }
  }, [members, currentMember, canSwitchMember])

  const [setCurrentMember] = useState(() =>
    createMemberSwitcher({
      getState: () => latest.current,
      getGuard: () => latest.current.canSwitchMember,
      persist: async (id) => setCurrentMemberId(await getDb(), id),
      apply: (member) => {
        // A refetch that started before the write would land with the old
        // member; drop it (the kv emit triggers a fresh one). Not for the
        // member already current: that tap may write nothing, so nothing
        // would read again what the dropped one was reading (issue #498).
        if (latest.current.currentMember?.id !== member.id) requestId.current++
        latest.current = { ...latest.current, currentMember: member }
        setCurrentMemberState(member)
        // persist() stored it (or it was stored already): no longer a fallback.
        setCurrentMemberStored(true)
      },
      onError: (err, memberId) => logError('household', err, { memberId }),
    })
  )

  const value = useMemo<HouseholdContextType>(
    () => ({
      household,
      members,
      currentMember,
      timezone: household?.timezone ?? deviceTimeZone(),
      onboardingComplete,
      startOnToday,
      memberChosen,
      currentMemberStored,
      loading,
      isLoading: loading,
      error,
      refresh,
      refetch: refresh,
      retry,
      setCurrentMember,
    }),
    [household, members, currentMember, onboardingComplete, startOnToday, memberChosen, currentMemberStored, loading, error, refresh, retry, setCurrentMember]
  )

  return <HouseholdContext.Provider value={value}>{children}</HouseholdContext.Provider>
}

export const useHousehold = () => useContext(HouseholdContext)
