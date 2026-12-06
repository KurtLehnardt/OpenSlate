/**
 * Which member is using this device, and the household snapshot that
 * HouseholdContext renders. Kept out of the React file so it can be tested
 * against a real database.
 *
 * The current member id lives in kv (KV_KEYS.currentMemberId). The Repos
 * interface has no kv access, so these helpers take the Driver explicitly
 * (the app-wide one from getDb(), never from inside repos.tx()).
 */
import type { Driver } from '../db/driver'
import { KV_KEYS, kvGet, kvSet } from '../db/kv'
import type { HouseholdRecord, MemberRecord } from '../db/rows'
import type { Repos } from '../db/repos/types'

/**
 * The stored member when it is still an active member of the list; otherwise
 * the first admin (list order); otherwise the first member; null when empty.
 */
export function resolveCurrentMember<M extends Pick<MemberRecord, 'id' | 'role'>>(
  members: readonly M[],
  storedId: string | null
): M | null {
  if (storedId) {
    const stored = members.find((m) => m.id === storedId)
    if (stored) return stored
  }
  return members.find((m) => m.role === 'admin') ?? members[0] ?? null
}

export function readCurrentMemberId(d: Driver): Promise<string | null> {
  return kvGet(d, KV_KEYS.currentMemberId)
}

/**
 * Persist the device's current member. Writes (and so emits 'kv' on the db
 * bus) only when the stored id actually changes: HouseholdContext refetches
 * on 'kv', so an unconditional write would make every no-op switch cost a
 * refetch. Resolves true when it wrote.
 */
export function setCurrentMemberId(d: Driver, memberId: string): Promise<boolean> {
  return d.tx(async (t) => {
    if ((await kvGet(t, KV_KEYS.currentMemberId)) === memberId) return false
    await kvSet(t, KV_KEYS.currentMemberId, memberId)
    return true
  })
}

export interface HouseholdSnapshot {
  household: HouseholdRecord | null
  /** Active members, sort_order asc (soft-deleted excluded). */
  members: MemberRecord[]
  currentMember: MemberRecord | null
}

/** Read-only: never writes, so refetching on a bus event cannot loop. */
export async function loadHouseholdSnapshot(repos: Repos, d: Driver): Promise<HouseholdSnapshot> {
  const household = await repos.households.get()
  if (!household) return { household: null, members: [], currentMember: null }
  const [members, storedId] = await Promise.all([repos.members.list(household.id), readCurrentMemberId(d)])
  return { household, members, currentMember: resolveCurrentMember(members, storedId) }
}
