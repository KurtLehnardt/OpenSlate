/**
 * Hand-off of an imported draft from the paste screen or the file picker to the
 * recipe form. A tiny in-memory store: route params are for short strings, and a
 * draft must never be written anywhere until the user taps Save.
 */
import type { ImportDraft } from './review'

let pending: ImportDraft | null = null
const listeners = new Set<() => void>()

export function setPendingDraft(draft: ImportDraft): void {
  pending = draft
  for (const l of [...listeners]) l()
}

/** Returns the pending draft once, then clears it. */
export function takePendingDraft(): ImportDraft | null {
  const d = pending
  pending = null
  return d
}

export function hasPendingDraft(): boolean {
  return pending !== null
}

export function clearPendingDraft(): void {
  pending = null
}

/** Called when a draft is set. Returns an unsubscribe function. */
export function subscribePendingDraft(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
