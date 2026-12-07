import type { UnlockWindow } from './pin-guard'

export interface PinLifecycleDeps {
  window: UnlockWindow
  /** Save the PIN lockout countdown (lib/pin.ts checkpointLockout). */
  checkpointLockout(): Promise<void>
}

/**
 * What hooks/usePinLifecycle does on an AppState change (pure apart from the
 * injected deps): going to the background marks the unlock window as away
 * and saves the lockout countdown; becoming active again lets the window
 * close after a long enough absence. 'inactive' (Control Centre, a system
 * alert, the app switcher) changes nothing. It never changes the profile.
 */
export function onPinAppStateChange(state: string, deps: PinLifecycleDeps): void {
  if (state === 'background') {
    deps.window.backgrounded()
    void deps.checkpointLockout().catch(() => undefined)
  } else if (state === 'active') {
    deps.window.foregrounded()
  }
}
