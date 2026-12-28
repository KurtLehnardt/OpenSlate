/**
 * Who may start an AI request (docs/specs/recipe-ideas.md, section 7). Call it for every request,
 * right before it: a hidden button is no check, and yesterday's answer is none either.
 *
 * - With a PIN on a shared display: the PIN for every request. The open unlock window does not
 *   count, and agreeing to one request does not open it.
 * - With a PIN on a personal device: the app's usual admin check, with its 5 minute window.
 * - Without a PIN: an admin profile, on every device.
 *
 * A device whose mode cannot be read counts as a shared one.
 */
import type { MemberRecord } from '../db/rows'
import type { DeviceMode } from '../device-mode'
import { isAdminMember, requireAdminAccess, type AdminAccessDeps } from '../pin-guard'

type Member = Pick<MemberRecord, 'role'> | null | undefined

export const AI_PIN_TITLE = 'PIN to write a recipe with AI'

export async function requireAiAccess(
  /** The current member, read at the moment of the request. */
  member: Member,
  /** What this device is, read at the moment of the request (`effectiveDeviceMode`). */
  readMode: () => Promise<DeviceMode>,
  deps: AdminAccessDeps = {},
): Promise<boolean> {
  let shared = true
  try {
    shared = (await readMode()) !== 'personal'
  } catch {
    // Unknown counts as shared: that is the stricter rule.
  }
  return requireAdminAccess(AI_PIN_TITLE, { destructive: { member }, everyTime: shared }, deps)
}

/**
 * Whether a screen has AI buttons at all. On a personal device a child does not see them. A shared
 * display does not know who stands in front of it, so they are there, and the PIN decides.
 */
export function showsAiButtons(member: Member, mode: DeviceMode): boolean {
  return mode === 'shared' || isAdminMember(member)
}
