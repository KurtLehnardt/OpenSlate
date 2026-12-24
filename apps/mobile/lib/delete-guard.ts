/**
 * The PIN rule for deleting household content (issue #366). Before it, the
 * protection was inverted: ticking a chore for a child asked for the PIN,
 * while deleting a whole list, a task, an event, a recipe or a photo asked
 * for nothing. Now, on EVERY device (shared display or personal), deleting
 * one of those asks for the Security PIN when one is set, like deleting an
 * album or removing a member already did. With no PIN set nothing is asked.
 *
 * One exception (deleteIsGated): an event of one of the device's own
 * calendars (EventKit, an iPhone's personal calendar) is not household
 * content, so on a personal device deleting it asks for nothing, as before.
 * On a shared display it is gated like any other event.
 *
 * It is requireAdminAccess (lib/pin-guard.ts) with its usual rules: the PIN
 * opens the admin unlock window, which later admin actions extend, so a
 * parent deleting several things types the PIN once. It does not pass the
 * `destructive` option: that one (restore, erase all, leaving a household)
 * also needs an admin profile when no PIN is set, and a list or a task can be
 * deleted by anyone in a household that set no PIN, as before.
 *
 * Everyday edits (adding items, editing an event or a task) are not gated.
 * Pure logic, no react-native import: the alert is passed in.
 */
import type { DeviceMode } from './device-mode'
import { hasAdminAccessNow, requireAdminAccess, type AdminAccessDeps } from './pin-guard'

export type DeleteKind = 'list' | 'task' | 'event' | 'recipe' | 'photo'

/** The PIN prompt's title for deleting one of each (deletePinReason for several photos). */
export const DELETE_PIN_REASONS: Record<DeleteKind, string> = {
  list: 'Delete list',
  task: 'Delete task',
  event: 'Delete event',
  recipe: 'Delete recipe',
  photo: 'Delete photo',
}

/** The PIN prompt's title: photos can be deleted several at a time, everything else one by one. */
export function deletePinReason(kind: DeleteKind, count = 1): string {
  return kind === 'photo' && count > 1 ? 'Delete photos' : DELETE_PIN_REASONS[kind]
}

/**
 * Whether a delete goes through the PIN rule: always, except an event of the
 * device's own calendars (EventKit) on a personal device.
 */
export function deleteIsGated(kind: DeleteKind, opts: { deviceCalendar?: boolean; mode: DeviceMode }): boolean {
  return !(kind === 'event' && opts.deviceCalendar === true && opts.mode === 'personal')
}

/** Ask for admin access to delete (the PIN when one is set and the unlock window is closed). Never throws. */
export function requireDeleteAccess(kind: DeleteKind, count = 1, deps?: AdminAccessDeps): Promise<boolean> {
  return requireAdminAccess(deletePinReason(kind, count), {}, deps)
}

/**
 * The same rule without a prompt, for a delete started inside a form sheet
 * (a PIN modal cannot be presented over a sheet): true with no PIN set or
 * while the unlock window is open. When false, the caller closes the sheet
 * and asks with requireDeleteAccess once it is gone.
 */
export function deleteAccessNow(deps?: Omit<AdminAccessDeps, 'ask'>): Promise<boolean> {
  return hasAdminAccessNow(deps)
}

export interface AlertButtonLike {
  text: string
  style?: 'default' | 'cancel' | 'destructive'
  onPress?: () => void
}

export interface DeleteQuestion {
  title: string
  message: string
  /** The destructive button; default 'Delete'. */
  confirm?: string
  /** How many are deleted (default 1): names the PIN prompt. */
  count?: number
}

export interface ConfirmDeleteDeps {
  /** React Native's Alert.alert (or a stand-in). */
  alert: (title: string, message: string, buttons: AlertButtonLike[]) => void
  /** Defaults to requireDeleteAccess. */
  requireAccess?: (kind: DeleteKind, count?: number) => Promise<boolean>
}

/**
 * Delete with the PIN rule: the PIN FIRST (its prompt is a modal and must not
 * meet an alert), then the usual "Are you sure?" question, then `run`. A
 * cancelled or wrong PIN shows nothing and changes nothing. Resolves once
 * the question is up (or the PIN was refused); `run` is called from the
 * question's destructive button.
 */
export async function confirmDelete(
  kind: DeleteKind,
  question: DeleteQuestion,
  run: () => void,
  deps: ConfirmDeleteDeps,
): Promise<boolean> {
  const allowed = await (deps.requireAccess ?? requireDeleteAccess)(kind, question.count)
  if (!allowed) return false
  deps.alert(question.title, question.message, [
    { text: 'Cancel', style: 'cancel' },
    { text: question.confirm ?? 'Delete', style: 'destructive', onPress: run },
  ])
  return true
}
