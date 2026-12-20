/**
 * Burn-in protection (#178): the clock moves to another place every few
 * minutes, so no pixel shows the same bright digit for hours. Pure: the
 * position is a function of the time, so there is no timer of its own (the
 * overlay already redraws on the minute) and a restart picks up in step.
 */

/** How long the clock stays put. */
export const BURN_IN_STEP_MS = 4 * 60_000

/** Distance kept between the clock box and every screen edge, in points. */
export const BURN_IN_MARGIN = 40

/** A place as a fraction (0 to 1) of the free space on each axis. */
export interface BurnInPosition {
  x: number
  y: number
}

/**
 * The places, in the order they are visited. Neighbouring steps are far
 * apart on purpose (a jump of a corner or two, not a nudge), so the lit
 * pixels differ between steps. Stays inside the screen with room for a margin.
 */
export const BURN_IN_POSITIONS: readonly BurnInPosition[] = [
  { x: 0, y: 1 },
  { x: 1, y: 0 },
  { x: 0, y: 0.35 },
  { x: 1, y: 1 },
  { x: 0.5, y: 0 },
  { x: 0, y: 0 },
  { x: 1, y: 0.65 },
  { x: 0.5, y: 1 },
]

/** The step number for a time: it changes once every BURN_IN_STEP_MS. */
export function burnInStep(now: number): number {
  return Math.floor(now / BURN_IN_STEP_MS)
}

/** Where the clock sits at `now`. */
export function burnInPosition(now: number): BurnInPosition {
  const n = BURN_IN_POSITIONS.length
  return BURN_IN_POSITIONS[(((burnInStep(now) % n) + n) % n)]
}

/**
 * The top-left corner of a `box` placed at `pos` inside `container`, keeping
 * `margin` from every edge. A box bigger than the free space is pinned to the
 * margin rather than pushed off the screen.
 */
export function placeBox(
  pos: BurnInPosition,
  container: { width: number; height: number },
  box: { width: number; height: number },
  margin: number
): { left: number; top: number } {
  const freeX = Math.max(0, container.width - box.width - 2 * margin)
  const freeY = Math.max(0, container.height - box.height - 2 * margin)
  return { left: margin + pos.x * freeX, top: margin + pos.y * freeY }
}

/**
 * Whether the clock should GLIDE to `target` or jump there. It glides only
 * for a burn-in step (the time moved on to the next place). A change of the
 * screen size (rotation, split view) is not a step: the clock jumps, so it
 * never slides across the screen, or off it, for seconds. The first placement
 * and Reduce Motion (glide 0) jump too.
 */
export function shouldGlide(o: { placed: boolean; lastStep: number | null; step: number; glideMs: number }): boolean {
  return o.placed && o.glideMs > 0 && o.lastStep !== null && o.lastStep !== o.step
}
