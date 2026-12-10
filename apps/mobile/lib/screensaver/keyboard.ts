/**
 * Reading keyboard frame events.
 *
 * keyboardDidShow / keyboardDidHide cover the docked keyboard. A floating or
 * split iPad keyboard moves and resizes without those events, but it does send
 * keyboardWillChangeFrame, so the frame event is treated as "the keyboard is
 * up" (or down) too, and any such event counts as activity.
 *
 * NOT SUPPORTED: typing on a hardware keyboard. With no on-screen keyboard
 * there is no keyboard event at all, so a long stretch of hardware typing and
 * no touching can still start the screensaver.
 */
export interface KeyboardFrame {
  /** Top edge of the keyboard in screen coordinates. */
  screenY: number
  height: number
}

/** Whether a keyboard frame is on screen: it has height and its top edge is above the bottom of the screen. */
export function keyboardFrameVisible(frame: KeyboardFrame | null | undefined, screenHeight: number): boolean {
  if (!frame) return false
  if (!(frame.height > 0)) return false
  return frame.screenY < screenHeight
}
