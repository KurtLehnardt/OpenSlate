/**
 * What Reduce Motion changes in the slideshow (#178). Pure numbers, so the
 * rule is tested and the overlay only reads it.
 *
 * With Reduce Motion on there is no crossfade (the photo changes in one
 * frame), the clock does not glide to its next place (it jumps), and each
 * photo stays longer, so the screen changes less often.
 */

/** Crossfade length between two photos. */
export const CROSSFADE_MS = 1200

/** How long a running crossfade still takes once another photo has been asked for: quick, but not a cut. */
export const CROSSFADE_FINISH_MS = 250

/** How long the clock takes to glide to its next place. */
export const CLOCK_GLIDE_MS = 3000

/** With Reduce Motion each photo stays twice as long, and never less than this. */
export const REDUCED_MIN_INTERVAL_SECONDS = 30

/** The time one photo stays on screen. */
export function effectiveIntervalMs(intervalSeconds: number, reduceMotion: boolean): number {
  const seconds = reduceMotion ? Math.max(intervalSeconds * 2, REDUCED_MIN_INTERVAL_SECONDS) : intervalSeconds
  return seconds * 1000
}

export function crossfadeMs(reduceMotion: boolean): number {
  return reduceMotion ? 0 : CROSSFADE_MS
}

export function clockGlideMs(reduceMotion: boolean): number {
  return reduceMotion ? 0 : CLOCK_GLIDE_MS
}
