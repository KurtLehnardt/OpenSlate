/**
 * A handle on display sleep mode for code outside the React tree that owns it
 * (the notification tap handlers in app/_layout.tsx). ScreensaverProvider
 * registers the temporary-wake function while it is mounted. Pure: no React.
 */
type WakeHandler = () => void

let handler: WakeHandler | null = null

export const sleepControl = {
  /** Registered by ScreensaverProvider; null on unmount. */
  setWakeHandler(next: WakeHandler | null): void {
    handler = next
  },
  /**
   * Start a temporary wake, as a tap on the dark screen does (it lasts until the device has been idle for the
   * screensaver's idle time). Does nothing when sleep mode is not mounted. Harmless outside the sleep window.
   */
  wake(): void {
    handler?.()
  },
}
