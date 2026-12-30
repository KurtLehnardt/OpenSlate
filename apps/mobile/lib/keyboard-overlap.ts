/** A view in the window: its top edge and its size, all from one measurement. */
export interface WindowFrame {
  y: number
  width: number
  height: number
}

/** The keyboard in the window, as `endCoordinates` of a keyboard event gives it. */
export interface KeyboardBox {
  screenY: number
  width: number
  height: number
}

/**
 * How much of a view, from its bottom edge up, is behind the docked keyboard.
 *
 * 0 without a keyboard, for one without height (what iOS reports with "Prefer Cross-Fade Transitions"), and for a
 * floating one: that is far narrower than the view, and the person moves it out of the way.
 */
export function keyboardOverlap(view: WindowFrame, keyboard: KeyboardBox | null | undefined): number {
  if (!keyboard || !(keyboard.height > 0) || keyboard.width < view.width / 2) return 0
  const overlap = view.y + view.height - keyboard.screenY
  return overlap > 0 ? overlap : 0
}
