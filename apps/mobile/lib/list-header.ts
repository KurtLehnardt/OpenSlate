/**
 * What the native bar of a pushed list has room for (issue #481). iOS does not shorten the views an app puts in the bar:
 * what is too wide is drawn over the back button, which then cannot be tapped. So the width of the name is limited here,
 * and the type, "Send to Kroger" and "Delete" buttons are in the bar only where the measured window has room for them.
 */

/** Room the back button, or "More", needs at one end of the bar, with its margins. */
export const HEADER_SIDE = 72
/** The type, "Send to Kroger" and "Delete" buttons together at the normal text size, rounded up. */
export const HEADER_ACTIONS_WIDTH = 340

/** A window this wide and high has room for the three buttons at the normal text size. A phone on its side is not as high. */
const ROOM = 600

export function listHeaderLayout(
  { width, height, fontScale }: { width: number; height: number; fontScale?: number },
  insets: { left: number; right: number }
): { actionsInHeader: boolean; titleMaxWidth: number } {
  const scale = Math.max(1, fontScale ?? 1)
  const actionsInHeader = width >= ROOM * scale && height >= ROOM
  const free = width - insets.left - insets.right
  // Without the buttons the name stays centred, so both ends are kept free. With them it also has a margin of 16 each side.
  const titleMaxWidth = actionsInHeader ? free - HEADER_SIDE - HEADER_ACTIONS_WIDTH * scale - 32 : free - 2 * HEADER_SIDE
  return { actionsInHeader, titleMaxWidth }
}
