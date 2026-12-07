import { useEffect } from 'react'
import { AppState } from 'react-native'
import { checkpointLockout, initLockout } from '../lib/pin'
import { adminUnlock } from '../lib/pin-guard'
import { onPinAppStateChange } from '../lib/pin-lifecycle'

/**
 * App-lifecycle duties of the parental PIN (mount once, in the root layout):
 * - starts any persisted PIN lockout's countdown at launch (initLockout) and
 *   saves its progress when the app goes to the background (checkpointLockout);
 * - feeds the admin unlock window (lib/pin-guard.ts adminUnlock), which closes
 *   after ADMIN_UNLOCK_BACKGROUND_MS or more in the background.
 * The decisions live in lib/pin-lifecycle.ts. It never changes the current
 * profile (issue #96).
 */
export function usePinLifecycle(): void {
  useEffect(() => {
    void initLockout()
    const sub = AppState.addEventListener('change', (state) =>
      onPinAppStateChange(state, { window: adminUnlock, checkpointLockout })
    )
    return () => sub.remove()
  }, [])
}
