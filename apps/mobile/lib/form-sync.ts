/**
 * Pure helpers for a form that mirrors shared server data.
 *
 * `base` is the last server snapshot the form was reconciled with, `seen` the
 * last snapshot received. A form is dirty when local values differ from base.
 * When a new snapshot arrives, a clean form adopts it; a dirty form keeps the
 * user's edits and only moves its base, so "dirty" is judged against the
 * newest server values.
 */

export type FormValues = Record<string, unknown>

export interface SyncState<T extends FormValues> {
  local: T
  base: T
  seen: T
}

export function shallowEqual(a: FormValues, b: FormValues): boolean {
  if (a === b) return true
  const keysA = Object.keys(a)
  if (keysA.length !== Object.keys(b).length) return false
  return keysA.every((k) => Object.is(a[k], b[k]))
}

export function initSync<T extends FormValues>(server: T): SyncState<T> {
  return { local: server, base: server, seen: server }
}

export function isDirty<T extends FormValues>(state: SyncState<T>): boolean {
  return !shallowEqual(state.local, state.base)
}

/** Fold a (possibly unchanged) server snapshot into the state. Returns the same object when nothing changed. */
export function applyServer<T extends FormValues>(state: SyncState<T>, server: T): SyncState<T> {
  if (shallowEqual(server, state.seen)) return state
  if (isDirty(state)) return { local: state.local, base: server, seen: server }
  return { local: server, base: server, seen: server }
}

export function editLocal<T extends FormValues>(state: SyncState<T>, patch: Partial<T>): SyncState<T> {
  return { ...state, local: { ...state.local, ...patch } }
}

/**
 * After a successful save: the saved snapshot (default: current local values)
 * becomes the base, so the form is clean. Pass the snapshot that was sent so
 * edits typed during the save stay dirty.
 */
export function markSaved<T extends FormValues>(state: SyncState<T>, saved?: T): SyncState<T> {
  return { ...state, base: saved ?? state.local }
}
