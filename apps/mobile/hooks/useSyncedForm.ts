import { useCallback, useState } from 'react'
import { useUnsavedInput } from './useUnsavedInput'
import {
  applyServer,
  editLocal,
  initSync,
  isDirty,
  markSaved,
  type FormValues,
  type SyncState,
} from '../lib/form-sync'

/**
 * Local form state that follows shared server data while the user has no
 * unsaved edits, and keeps their edits when they do. `server` may be a fresh
 * object every render; it is compared by value. Unsaved edits also keep the app from going back to Today.
 */
export function useSyncedForm<T extends FormValues>(server: T) {
  const [state, setState] = useState<SyncState<T>>(() => initSync(server))

  // Derive during render (React's "adjust state on prop change" pattern).
  const next = applyServer(state, server)
  if (next !== state) setState(next)

  const dirty = isDirty(next)
  useUnsavedInput(dirty)

  const set = useCallback((patch: Partial<T>) => setState((s) => editLocal(s, patch)), [])
  const saved = useCallback((fields?: Partial<T>) => setState((s) => markSaved(s, fields)), [])

  return {
    values: next.local,
    /** Newest server snapshot; diff against it to get the fields to save. */
    base: next.base,
    set,
    saved,
    dirty,
  }
}
