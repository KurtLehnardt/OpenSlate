/**
 * Who needs the parental PIN, as pure decisions plus a small imperative
 * bridge to the one PIN modal (components/PinPromptHost.tsx).
 *
 * Member roles: 'admin' (parent), 'member' (non-admin adult or teen),
 * 'child'. Rank: child < member < admin.
 */
import type { MemberRecord } from './db/rows'
import type { MemberSwitchGuard } from './household/current-member'
import { hasPinOrUnknown } from './pin'

type Role = MemberRecord['role']
type WithRole = Pick<MemberRecord, 'role'>

const RANK: Record<string, number> = { child: 0, member: 1, admin: 2 }
const rank = (role: Role) => RANK[role] ?? 0

/**
 * Whether switching the device's current member needs the PIN. With no PIN
 * set, switching is open. With one set, the PIN is needed to become an admin
 * (unless an admin is already current) and for any move up in rank (e.g.
 * child -> member). Moving down or sideways is free. With no current member
 * (`from` null) any admin target needs the PIN.
 */
export function memberSwitchNeedsPin(to: WithRole, from: WithRole | null, pinSet: boolean): boolean {
  if (!pinSet) return false
  if (from?.role === 'admin') return false
  if (to.role === 'admin') return true
  return from != null && rank(to.role) > rank(from.role)
}

/**
 * What a PIN-gated action (ParentalLock) shows:
 * - 'verify': a PIN is set; ask for it.
 * - 'setup': onboarding is complete but this device has no PIN (restored to a
 *   new iPad, or the PIN was never set). Route to PIN setup, behind device
 *   authentication when the iPad has a passcode, instead of silently opening
 *   admin power. Setting the PIN then completes the action.
 * - 'open': no PIN and onboarding not finished (first-run): nothing to protect yet.
 */
export type ActionGate = 'open' | 'verify' | 'setup'
export function decideActionGate(pinSet: boolean, onboardingComplete: boolean): ActionGate {
  if (pinSet) return 'verify'
  return onboardingComplete ? 'setup' : 'open'
}

// ---- imperative prompt bridge -----------------------------------------------

/** Show the PIN modal; resolves true only on a verified PIN (or a PIN just set). */
export type PinPrompter = (title: string) => Promise<boolean>

let prompter: PinPrompter | null = null

/** Called by PinPromptHost on mount; returns the unregister function. */
export function registerPinPrompter(p: PinPrompter): () => void {
  prompter = p
  return () => {
    if (prompter === p) prompter = null
  }
}

/**
 * Ask for the PIN through the mounted PinPromptHost. Never throws; resolves
 * false (deny) when no host is mounted or anything fails.
 */
export async function requestPin(title = 'Parental Lock'): Promise<boolean> {
  const p = prompter
  if (!p) return false
  try {
    return (await p(title)) === true
  } catch {
    return false
  }
}

export interface MemberSwitchGuardDeps {
  isPinSet?: () => Promise<boolean>
  ask?: PinPrompter
}

/**
 * The HouseholdProvider canSwitchMember guard. Never throws: any error denies.
 * The Keychain being unreadable counts as "PIN set" (hasPinOrUnknown).
 */
export function createMemberSwitchGuard(deps: MemberSwitchGuardDeps = {}): MemberSwitchGuard {
  const isPinSet = deps.isPinSet ?? hasPinOrUnknown
  const ask = deps.ask ?? requestPin
  return async (to, from) => {
    try {
      if (!memberSwitchNeedsPin(to, from, await isPinSet())) return true
      return (await ask(to.role === 'admin' ? `Switch to ${to.name}` : 'Switch member')) === true
    } catch {
      return false
    }
  }
}

/**
 * Admin-only actions re-check the role at the moment they run, not only by
 * hiding UI: a stale button or a deep link must not act for a non-admin.
 */
export function isAdminMember(member: WithRole | null | undefined): boolean {
  return member?.role === 'admin'
}
