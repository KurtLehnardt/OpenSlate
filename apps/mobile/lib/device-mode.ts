/**
 * Shared family display (issue #366): whether this device hangs on the wall
 * for the whole family ('shared') or belongs to one person ('personal').
 * Pure logic, no react-native import, so it stays unit-testable under plain
 * node. Storage is lib/device-mode-store.ts (kv, this device only: never
 * synced and never in a backup).
 *
 * Why it exists: the app models one current profile, which is how a phone
 * works. On the wall iPad "yourself" is whoever was last picked in More, so
 * every child counted as someone else and met the PIN pad when ticking their
 * own chore. On a shared display a chore is completed for the member whose
 * column (or name) was tapped, with no PIN, and an Undo toast follows. A
 * personal device keeps the PIN rules of issue #96 for completions.
 *
 * Deleting content asks for the PIN on every device (lib/delete-guard.ts);
 * that rule does not depend on this setting.
 */
import { deviceWord } from './picture-elsewhere'

export type DeviceMode = 'shared' | 'personal'

export const DEVICE_MODES: readonly DeviceMode[] = ['shared', 'personal']

/** The stored value as a mode, or null when nothing (or junk) is stored. */
export function parseDeviceMode(value: unknown): DeviceMode | null {
  return value === 'shared' || value === 'personal' ? value : null
}

/**
 * The mode a device gets when nobody chose one: an iPad is most likely the
 * wall display, anything else (an iPhone) belongs to one person.
 */
export function defaultDeviceMode(isPad: boolean): DeviceMode {
  return isPad ? 'shared' : 'personal'
}

export interface DeviceModeState {
  mode: DeviceMode
  /** The one-time "this device is now set up as…" notice is owed (an existing install got the default). */
  notice: boolean
}

export interface ResolvedDeviceMode extends DeviceModeState {
  /** Write `mode` (and the notice flag) to kv now: an existing install is being migrated. */
  persist: boolean
}

/**
 * What a device is, from what is stored:
 * - a stored choice wins (the notice is owed only while its flag is set);
 * - an EXISTING install (onboarding already complete) with nothing stored was
 *   set up before this setting: it gets the default for its kind
 *   (defaultDeviceMode) once, stored, with the one-time notice that offers to
 *   change it;
 * - a NEW install (onboarding not finished) is asked in onboarding; until
 *   then it reads as the default and nothing is written.
 */
export function resolveDeviceMode(input: {
  stored: string | null
  noticeStored: string | null
  onboardingComplete: boolean
  isPad: boolean
}): ResolvedDeviceMode {
  const stored = parseDeviceMode(input.stored)
  if (stored) return { mode: stored, notice: input.noticeStored === '1', persist: false }
  const mode = defaultDeviceMode(input.isPad)
  if (input.onboardingComplete) return { mode, notice: true, persist: true }
  return { mode, notice: false, persist: false }
}

// ---- who may complete what -----------------------------------------------------

/**
 * Who may credit a completion to `targetId`:
 * - 'self': the device's own profile crediting themselves (personal device);
 * - 'free': a shared display, where the tap names the member (their column or
 *   their name), so nobody needs the PIN to tick a chore;
 * - 'admin': a personal device crediting someone else (issue #96): the PIN
 *   when one is set, or the open unlock window.
 * The backstops of lib/mark-done-for.ts (an active member, a member of a
 * shared task, once per household day, due today) apply in every case.
 */
export type CompletionAccess = 'self' | 'free' | 'admin'

export function completionAccess(mode: DeviceMode, actorId: string | null | undefined, targetId: string): CompletionAccess {
  if (mode === 'shared') return 'free'
  return actorId && actorId === targetId ? 'self' : 'admin'
}

/** Whether `access` needs requireAdminAccess (which is open when no PIN is set). */
export function needsAdmin(access: CompletionAccess): boolean {
  return access === 'admin'
}

/**
 * Undoing a completion from its Undo toast, while the toast is up: free on a
 * shared display (the same person who just tapped is still there). Nothing
 * else in the app undoes a completion, so there is no path once the toast is
 * gone; this answers 'admin' for that case so a later path inherits the rule.
 */
export function undoCompletionAccess(mode: DeviceMode, toastShowing: boolean): 'free' | 'admin' {
  return mode === 'shared' && toastShowing ? 'free' : 'admin'
}

/**
 * Star values on a shared display (issue #366): since any tap there credits a
 * member with no PIN, setting what a chore is worth is the admin action
 * instead. Saving a task whose star value changed, or a new task worth any
 * stars, needs admin access there. A personal device is unchanged (the PIN
 * guards crediting someone else instead). `before` is null for a new task.
 */
export function starChangeNeedsAdmin(mode: DeviceMode, before: number | null | undefined, after: number): boolean {
  if (mode !== 'shared') return false
  const next = Math.max(0, Math.floor(after || 0))
  if (before === null || before === undefined) return next > 0
  return next !== Math.max(0, Math.floor(before || 0))
}

/** How long the Undo toast after a completion stays up (a child reading it from across the room). */
export const COMPLETION_UNDO_MS = 8_000
/** With VoiceOver on: long enough to hear the announcement and find Undo. */
export const COMPLETION_UNDO_SCREEN_READER_MS = 15_000

export function completionUndoMs(screenReader: boolean): number {
  return screenReader ? COMPLETION_UNDO_SCREEN_READER_MS : COMPLETION_UNDO_MS
}

/** The toast text, also what VoiceOver announces: "Ann: Feed the dog done". */
export function completionToastText(memberName: string | undefined, taskTitle: string): string {
  const name = memberName?.trim() || 'Someone'
  return `${name}: ${taskTitle.trim() || 'Task'} done`
}

/**
 * After Undo (tasks.undoCompletion): "Feed the dog is not done for Ann"; when
 * the stars are already spent (a reward redeemed meanwhile, which counts as
 * spent while it is pending) nothing is changed and the toast says so; when
 * the completion is gone (undone on another device), there is nothing to undo.
 */
export function undoneToastText(memberName: string | undefined, taskTitle: string, result: 'removed' | 'gone' | 'spent'): string {
  const name = memberName?.trim() || 'Someone'
  if (result === 'removed') return `${taskTitle.trim() || 'Task'} is not done for ${name}`
  if (result === 'spent') return `${name} already spent these stars.`
  return 'Nothing to undo. It was already changed.'
}

// ---- copy ------------------------------------------------------------------------

export const DEVICE_MODE_QUESTION = 'Where will this device live?'

export const DEVICE_MODE_CHOICES: Record<DeviceMode, { label: string; hint: string }> = {
  shared: {
    label: 'On the wall (shared)',
    hint: 'A shared family display. Children tick their own chores and redeem rewards without the PIN. Each tap says who it is for.',
  },
  personal: {
    label: 'With me (personal)',
    hint: 'One person uses it. Crediting a chore to someone else asks for the PIN when one is set.',
  },
}

/** The one-time notice an existing install gets with its default. */
export function deviceModeNoticeText(mode: DeviceMode, isPad: boolean): string {
  const device = deviceWord(isPad)
  return mode === 'shared'
    ? `This ${device} is now set up as a shared family display. Children can tick their own chores here without the PIN, and Undo shows after each one.`
    : `This ${device} is set up as a personal device. If it hangs on the wall for the whole family, make it a shared display.`
}
