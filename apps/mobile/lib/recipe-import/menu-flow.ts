/**
 * Sequencing for the Import menu. iOS refuses to present the document picker or
 * push a screen while the menu's Modal is still on its way out, and the picker
 * then never resolves (every later pick in the session fails with "picking in
 * progress"). So a choice closes the menu first and runs only after the Modal
 * reports it is gone (its onDismiss), with the timer fallback of
 * lib/after-dismiss.ts.
 */
import type { AfterDismiss } from '../after-dismiss'

/** Closes the menu now and runs `action` once, after the menu is dismissed. */
export function runAfterMenuClosed(after: AfterDismiss, close: () => void, action: () => void): void {
  after.arm(action)
  close()
}
