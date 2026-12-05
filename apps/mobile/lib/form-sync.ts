/**
 * Pure helpers for a form that mirrors shared server data.
 *
 * `base` is the last server snapshot the form was reconciled with, `seen` the
 * last snapshot received. A form is dirty when local values differ from base.
 * When a new snapshot arrives each field is rebased on its own: a field the
 * user never touched (local equals base) takes the server value, a field the
 * user edited keeps their value. The base always moves to the new snapshot, so
 * "dirty" is judged against the newest server values and a save only needs to
 * carry the fields the user changed.
 */

// Primitives only: fields are compared with Object.is, so object or array
// values would look changed on every render and could never be rebased.
export type FormValues = Record<string, string | number | boolean | null | undefined>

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

/** The fields where local differs from base: what a save has to send. */
export function changedFields<T extends FormValues>(base: T, local: T): Partial<T> {
  const out: Partial<T> = {}
  for (const k of Object.keys(local) as (keyof T)[]) {
    if (!Object.is(local[k], base[k])) out[k] = local[k]
  }
  return out
}

/**
 * Fold a (possibly unchanged) server snapshot into the state, field by field.
 * Returns the same object when nothing changed.
 */
export function applyServer<T extends FormValues>(state: SyncState<T>, server: T): SyncState<T> {
  if (shallowEqual(server, state.seen)) return state
  const local = { ...server }
  for (const k of Object.keys(server) as (keyof T)[]) {
    // Edited by the user: keep their value. Untouched: follow the server.
    if (!Object.is(state.local[k], state.base[k])) local[k] = state.local[k]
  }
  return { local, base: server, seen: server }
}

export function editLocal<T extends FormValues>(state: SyncState<T>, patch: Partial<T>): SyncState<T> {
  return { ...state, local: { ...state.local, ...patch } }
}

/**
 * After a successful save: the saved fields (default: every changed field)
 * are folded into the base, so they are clean. Pass the fields that were
 * actually sent so edits typed during the save stay dirty, and so a server
 * snapshot that arrived mid-save keeps its values for the other fields.
 */
export function markSaved<T extends FormValues>(state: SyncState<T>, saved?: Partial<T>): SyncState<T> {
  return { ...state, base: { ...state.base, ...(saved ?? changedFields(state.base, state.local)) } }
}
