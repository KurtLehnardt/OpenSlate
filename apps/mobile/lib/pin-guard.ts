/**
 * Who needs the parental PIN, as pure decisions plus a small imperative
 * bridge to the one PIN modal (components/PinPromptHost.tsx).
 *
 * ONE RULE for every gate: with no PIN set, nothing is gated (the PIN step is
 * optional). With a PIN set, admin actions and becoming an admin need it.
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

/** What a PIN-gated action (ParentalLock) does: ask for the PIN, or open. */
export type ActionGate = 'open' | 'verify'
export function decideActionGate(pinSet: boolean): ActionGate {
  return pinSet ? 'verify' : 'open'
}

/**
 * Admin-only actions re-check the role at the moment they run, not only by
 * hiding UI: a stale button or a deep link must not act for a non-admin.
 */
export function isAdminMember(member: WithRole | null | undefined): boolean {
  return member?.role === 'admin'
}

/**
 * An admin-only form (Add Member, new reward) that is open while the current
 * profile stops being an admin (auto-lock, profile switch) closes itself;
 * not while a save is in flight (its submit re-checks the role instead).
 */
export function shouldCloseAdminForm(input: {
  visible: boolean
  saving: boolean
  member: WithRole | null | undefined
}): boolean {
  return input.visible && !input.saving && !isAdminMember(input.member)
}

/**
 * Who may set the first PIN, change it or remove it: an admin current member,
 * or anyone during first-run onboarding (no members exist yet; the person
 * setting up the household is its parent). "Forgot PIN" (device auth) is the
 * separate recovery path and is audited instead (see lib/pin.ts).
 */
export function canManagePin(onboardingComplete: boolean, member: WithRole | null | undefined): boolean {
  return !onboardingComplete || isAdminMember(member)
}

/**
 * Which PIN banners to show.
 * - resetNotice: an unacknowledged device-auth reset, shown to admins only.
 * - noPin: no PIN on this device and the household has a child (More tab);
 *   dismissible for the session.
 */
export function pinBanners(input: {
  isAdmin: boolean
  pinSet: boolean
  hasChild: boolean
  resetAtMs: number | null
  noPinDismissed: boolean
}): { resetNotice: boolean; noPin: boolean } {
  return {
    resetNotice: input.isAdmin && input.resetAtMs != null,
    noPin: !input.pinSet && input.hasChild && !input.noPinDismissed,
  }
}

/** Background time after which an admin profile drops back to a non-admin. */
export const ADMIN_AUTO_LOCK_MS = 2 * 60_000

/**
 * Auto-lock: true when a PIN is set, an admin is the current member and the
 * app was in the background for at least `thresholdMs`. `awayMs` should be
 * the larger of the wall-clock and monotonic measurements, so moving the
 * clock back while away does not dodge it.
 */
export function shouldAutoLock(input: {
  pinSet: boolean
  isAdmin: boolean
  awayMs: number
  thresholdMs?: number
}): boolean {
  return input.pinSet && input.isAdmin && input.awayMs >= (input.thresholdMs ?? ADMIN_AUTO_LOCK_MS)
}

// ---- imperative prompt bridge -----------------------------------------------

/**
 * Show the PIN modal; resolves true only on a verified PIN.
 * - `signal` aborts when the request timed out: close the modal and resolve
 *   false once it has been dismissed (so nothing else opens over it).
 * - call `activity()` on every user input: it restarts the idle timeout.
 */
export interface PinPromptControl {
  signal: AbortSignal
  activity(): void
}
export type PinPrompter = (title: string, control: PinPromptControl) => Promise<boolean>

let prompter: PinPrompter | null = null

/** Called by PinPromptHost on mount; returns the unregister function. */
export function registerPinPrompter(p: PinPrompter): () => void {
  prompter = p
  return () => {
    if (prompter === p) prompter = null
  }
}

/** A PIN request with no user input for this long is denied. */
export const PIN_REQUEST_TIMEOUT_MS = 60_000
/** After a timeout, how long to wait for the host to finish closing its modal. */
export const PIN_ABORT_GRACE_MS = 3_000

/**
 * Ask for the PIN through the mounted PinPromptHost. Never throws and never
 * hangs: resolves false (deny) when no host is mounted, anything fails, or
 * there is no input for `timeoutMs` (restarted by control.activity()). On a
 * timeout the host is told to close (abort) and this waits for it to settle,
 * i.e. for its modal to be dismissed, up to PIN_ABORT_GRACE_MS, so a caller
 * that opens another modal on `false` does not collide with the closing one.
 */
export async function requestPin(
  title = 'Parental Lock',
  timeoutMs = PIN_REQUEST_TIMEOUT_MS,
  graceMs = PIN_ABORT_GRACE_MS,
): Promise<boolean> {
  const p = prompter
  if (!p) return false
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let graceTimer: ReturnType<typeof setTimeout> | undefined
  let onTimeout: () => void = () => undefined
  const timedOut = new Promise<void>((resolve) => {
    onTimeout = resolve
  })
  const arm = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      controller.abort()
      onTimeout()
    }, timeoutMs)
  }
  try {
    arm()
    const answer = p(title, {
      signal: controller.signal,
      activity: () => {
        if (!controller.signal.aborted) arm()
      },
    }).then(
      (ok) => ok === true,
      () => false,
    )
    const first = await Promise.race([answer, timedOut.then(() => 'timeout' as const)])
    if (first !== 'timeout') return first
    const grace = new Promise<void>((resolve) => {
      graceTimer = setTimeout(resolve, graceMs)
    })
    await Promise.race([answer, grace])
    return false
  } catch {
    return false
  } finally {
    clearTimeout(timer)
    clearTimeout(graceTimer)
  }
}

export interface MemberSwitchGuardDeps {
  isPinSet?: () => Promise<boolean>
  ask?: (title: string) => Promise<boolean>
}

/**
 * The HouseholdProvider canSwitchMember guard. Never throws: any error denies.
 * The Keychain being unreadable counts as "PIN set" (hasPinOrUnknown).
 */
export function createMemberSwitchGuard(deps: MemberSwitchGuardDeps = {}): MemberSwitchGuard {
  const isPinSet = deps.isPinSet ?? hasPinOrUnknown
  const ask = deps.ask ?? ((title: string) => requestPin(title))
  return async (to, from) => {
    try {
      if (!memberSwitchNeedsPin(to, from, await isPinSet())) return true
      return (await ask(to.role === 'admin' ? `Switch to ${to.name}` : 'Switch member')) === true
    } catch {
      return false
    }
  }
}
