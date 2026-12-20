/**
 * Holds the screensaver off while Kroger's sign-in sheet is open. The sheet is a system
 * presentation, so the screensaver overlay cannot be shown on top of it, and with keep-awake the
 * screen could stay on all night. The sheet registers with the presentation gate before it opens
 * and unregisters in a finally block, so a cancel or an error also releases the gate.
 * Same pattern as the photo picker (hooks/usePresented.ts).
 */
import type { PresentationGate } from '../../screensaver/presented'
import type { OpenAuth } from './connect'

export function gatedOpenAuth(gate: Pick<PresentationGate, 'register' | 'requestPresent'>, open: OpenAuth): OpenAuth {
  return async (url, callbackScheme) => {
    const release = gate.register()
    try {
      // If the screensaver overlay is up, it is dismissed first, because iOS refuses to present two things at once.
      await new Promise<void>((resolve) => gate.requestPresent(resolve))
      return await open(url, callbackScheme)
    } finally {
      release()
    }
  }
}
