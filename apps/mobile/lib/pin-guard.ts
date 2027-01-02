/**
 * The Security PIN gate rules, as pure decisions plus a small imperative
 * bridge to the one PIN modal (components/PinPromptHost.tsx). See issue #96.
 *
 * - Profiles are for attributing tasks and meals: switching profiles never
 *   asks for the PIN, and the app opens on the last used profile.
 * - The PIN guards ADMIN AREAS AND ACTIONS only (household settings, add or
 *   remove members, reward approval and creation, the PIN settings screen,
 *   backup, restore, erase all data, and on every device deleting a list, a
 *   task, an event or a recipe: lib/delete-guard.ts, issue #366), whichever
 *   profile is selected. Crediting a chore to someone else is an admin action
 *   on a personal device only; on a shared family display it is free
 *   (lib/device-mode.ts). A
 *   successful PIN opens a short in-memory unlock window (ADMIN_UNLOCK_WINDOW_MS)
 *   that each admin action extends; it closes on timeout and when the app has
 *   been in the background for ADMIN_UNLOCK_BACKGROUND_MS or more.
 * - With NO PIN set, nothing is gated, except that the destructive actions
 *   (restore, erase all) still need an admin profile (isAdminMember).
 */
import type { MemberRecord } from './db/rows'
import { hasPinOrUnknown } from './pin'

type WithRole = Pick<MemberRecord, 'role'>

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
  title = 'Security PIN',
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

// ---- admin unlock window ------------------------------------------------------

/** How long a correct PIN keeps admin areas open; each admin action extends it. */
export const ADMIN_UNLOCK_WINDOW_MS = 5 * 60_000
/** Background time that closes the unlock window. */
export const ADMIN_UNLOCK_BACKGROUND_MS = 2 * 60_000

export interface UnlockWindowClock {
  /** Monotonic ms (performance.now): the window never trusts the wall clock. */
  mono(): number
  /** Wall-clock ms: only used, with mono, to measure time in the background. */
  wall(): number
}

export interface UnlockWindow {
  isOpen(): boolean
  /** Open (or re-open) the window for the full length. */
  grant(): void
  /** Extend an open window to the full length; no effect when closed. */
  extend(): void
  close(): void
  /** The app went to the background. */
  backgrounded(): void
  /** The app is active again: closes the window after a long enough absence. */
  foregrounded(): void
}

const defaultClock: UnlockWindowClock = {
  mono: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  wall: () => Date.now(),
}

/**
 * In-memory only: a new process (cold start) always starts locked.
 *
 * Residual risk: the window counts down on the steady clock (performance.now),
 * which pauses while the device sleeps, so an iPad that sleeps with the app
 * in front keeps the remaining time; and the background check also reads the
 * wall clock, which a child can set back on an iPad without a passcode. Both
 * are bounded by the 5-minute window and the 2-minute background rule.
 */
export function createUnlockWindow(
  clock: UnlockWindowClock = defaultClock,
  windowMs = ADMIN_UNLOCK_WINDOW_MS,
  backgroundMs = ADMIN_UNLOCK_BACKGROUND_MS,
): UnlockWindow {
  let until = -Infinity
  let away: { mono: number; wall: number } | null = null
  const isOpen = () => clock.mono() < until
  return {
    isOpen,
    grant: () => {
      until = clock.mono() + windowMs
    },
    extend: () => {
      if (isOpen()) until = clock.mono() + windowMs
    },
    close: () => {
      until = -Infinity
    },
    backgrounded: () => {
      if (!away) away = { mono: clock.mono(), wall: clock.wall() }
    },
    foregrounded: () => {
      if (!away) return
      // The larger measure: moving the clock back while away does not help,
      // and monotonic time that stalled during device sleep is covered too.
      const awayMs = Math.max(clock.mono() - away.mono, clock.wall() - away.wall)
      away = null
      if (awayMs >= backgroundMs) until = -Infinity
    },
  }
}

/** The app's window (module-level). hooks/usePinLifecycle.ts feeds it AppState. */
export const adminUnlock: UnlockWindow = createUnlockWindow()

export interface AdminAccessDeps {
  isPinSet?: () => Promise<boolean>
  ask?: (reason: string) => Promise<boolean>
  window?: UnlockWindow
}

export interface AdminAccessOptions {
  /**
   * Restore and erase all: with no PIN set, still require an admin profile.
   * Pass the CURRENT member (read at the moment of the action).
   */
  destructive?: { member: WithRole | null | undefined }
  /**
   * Ask for the PIN although the unlock window is open, and leave the window as it is: neither opened nor
   * extended. For an AI request on a shared display (docs/specs/recipe-ideas.md, section 7), where the next
   * person at the wall may be a child, and where agreeing to one request must not open the admin areas.
   */
  everyTime?: boolean
}

/**
 * The gate for every admin area and action. Never throws; denies on cancel,
 * timeout or any error. With a PIN set: true while the unlock window is open
 * (and extends it), otherwise asks for the PIN and opens the window on
 * success. With `everyTime` it always asks and never touches the window. With no
 * PIN set: true, except destructive actions, which need an admin profile. The Keychain being unreadable counts as "PIN set".
 */
export async function requireAdminAccess(
  reason: string,
  options: AdminAccessOptions = {},
  deps: AdminAccessDeps = {},
): Promise<boolean> {
  const win = deps.window ?? adminUnlock
  try {
    const pinSet = await (deps.isPinSet ?? hasPinOrUnknown)()
    if (!pinSet) return options.destructive ? isAdminMember(options.destructive.member) : true
    if (win.isOpen() && !options.everyTime) {
      win.extend()
      return true
    }
    const ok = (await (deps.ask ?? ((r: string) => requestPin(r)))(reason)) === true
    if (ok && !options.everyTime) win.grant()
    return ok
  } catch {
    return false
  }
}

/**
 * requireAdminAccess without a prompt: for a submit inside a form sheet, where
 * a PIN modal cannot be presented over the sheet. True (and extends) while the
 * window is open or when no PIN is set (with `options.destructive`, no PIN
 * still needs an admin profile, as in requireAdminAccess); never throws.
 */
export async function hasAdminAccessNow(
  deps: Omit<AdminAccessDeps, 'ask'> = {},
  options: AdminAccessOptions = {},
): Promise<boolean> {
  const win = deps.window ?? adminUnlock
  try {
    if (!(await (deps.isPinSet ?? hasPinOrUnknown)())) return options.destructive ? isAdminMember(options.destructive.member) : true
    if (!win.isOpen()) return false
    win.extend()
    return true
  } catch {
    return false
  }
}

export const ADMIN_ACCESS_EXPIRED_TITLE = 'Security PIN needed'
export const ADMIN_ACCESS_EXPIRED_MESSAGE =
  'Unlock expired, nothing was changed. Start again.'

/**
 * Show admin controls (Add, Remove, Save, Approve, New reward)? To admins, and
 * to every profile when a PIN is set (the PIN then decides).
 */
export function showAdminControls(member: WithRole | null | undefined, pinSet: boolean): boolean {
  return pinSet || isAdminMember(member)
}

/**
 * Entering an admin SCREEN (hooks/useAdminGate.ts): 'allow' with no PIN set
 * or while the unlock window is open, else 'prompt'.
 */
export function decideScreenGate(pinSet: boolean, windowOpen: boolean): 'allow' | 'prompt' {
  return !pinSet || windowOpen ? 'allow' : 'prompt'
}

/**
 * useAdminGate: what to do with a PIN answer. A run whose screen lost focus
 * or whose pane was hidden meanwhile is stale: its answer is ignored (the
 * newer run waits on the same prompt and applies it instead).
 */
export function decideGateAnswer(ok: boolean, stale: boolean): 'ignore' | 'allow' | 'deny' {
  if (stale) return 'ignore'
  return ok ? 'allow' : 'deny'
}

/** useAdminGate cleanup: keep the content shown on blur only while the window is open. */
export function keepAllowedOnBlur(windowOpen: boolean): boolean {
  return windowOpen
}
