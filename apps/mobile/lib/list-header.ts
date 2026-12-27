/**
 * What the native bar of a pushed list has room for (issue #481). iOS does not shorten the views an app puts in the bar:
 * what is too wide is drawn over the back button or off the screen. So the width of the name is limited here, and the
 * type, "Send to Kroger" and "Delete" buttons are in the bar only where the measured window has room for them.
 */

/** Room the back button, or "More", needs at one end of the bar, with its margins. */
export const HEADER_SIDE = 72
/** The type and "Delete" buttons at the normal text size, rounded up. */
export const TYPE_AND_DELETE_WIDTH = 180
/** "Send to Kroger" at the normal text size, rounded up. */
export const SEND_WIDTH = 150
/** The gap between the name and those buttons, and the margin after them. */
export const ACTIONS_MARGIN = 56

/** With the buttons in the bar the name has at least this much. */
const MIN_TITLE = 120
/** A phone on its side is wide, but not as high as this. */
const MIN_HEIGHT = 600

export function listHeaderLayout(
  { width, height, fontScale }: { width: number; height: number; fontScale?: number },
  insets: { left: number; right: number },
  send: boolean
): { actionsInHeader: boolean; titleMaxWidth: number } {
  const scale = Math.max(1, fontScale ?? 1)
  const free = width - insets.left - insets.right
  // iOS centres the name, so the room the buttons take on the right is not to be had on the left either.
  const beside = free - 2 * ((TYPE_AND_DELETE_WIDTH + (send ? SEND_WIDTH : 0)) * scale + ACTIONS_MARGIN)
  const actionsInHeader = height >= MIN_HEIGHT && beside >= MIN_TITLE
  return { actionsInHeader, titleMaxWidth: actionsInHeader ? beside : free - 2 * HEADER_SIDE }
}
