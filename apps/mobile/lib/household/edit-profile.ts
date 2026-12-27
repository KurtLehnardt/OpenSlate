/**
 * Saving Settings > Profile (issue #498). The screen shows the current member,
 * which is the first member while nobody is chosen on the device. The write
 * follows the rule of the member sheet (./edit-member): changing your own
 * name, colour or picture is free, changing anyone else takes admin access.
 * "Yourself" is decided here, from the database, when the write happens
 * (selfMemberId), not by the screen.
 *
 * Unlike the member sheet, a device with no PIN asks for no admin profile:
 * without a PIN the profile screen is open, as before.
 *
 * Pure of react-native, so it runs under plain node against a real database.
 */
import type { Driver } from '../db/driver'
import type { MemberRecord } from '../db/rows'
import type { Repos } from '../db/repos/types'
import { effectiveDeviceMode } from '../device-mode-store'
import { hasAdminAccessNow, type AdminAccessDeps } from '../pin-guard'
import { loadHouseholdSnapshot, selfMemberId } from './current-member'
import { editMember, type MemberEdit } from './edit-member'

/** Only the fields the person changed; the rest is left out. */
export type ProfileEdit = Omit<MemberEdit, 'role'>

export interface ProfileDeps extends Omit<AdminAccessDeps, 'ask'> {
  /** Whether this device is an iPad (the default device mode). */
  isPad: boolean
}

async function profileActorId(repos: Repos, d: Driver, isPad: boolean): Promise<string | null> {
  const { currentMember, currentMemberStored } = await loadHouseholdSnapshot(repos, d)
  return selfMemberId(currentMember?.id, currentMemberStored, await effectiveDeviceMode(d, { isPad }))
}

/** Whether changing `memberId` takes admin access: the screen asks for the PIN before it writes. */
export async function profileNeedsAdmin(repos: Repos, d: Driver, memberId: string, isPad: boolean): Promise<boolean> {
  return (await profileActorId(repos, d, isPad)) !== memberId
}

/** editMember for the profile screen: throws MemberEditError and changes nothing when refused. */
export async function editProfile(repos: Repos, d: Driver, input: ProfileEdit, deps: ProfileDeps): Promise<MemberRecord> {
  return editMember(repos, input, {
    actorId: await profileActorId(repos, d, deps.isPad),
    hasAdminAccess: () => hasAdminAccessNow(deps),
  })
}
