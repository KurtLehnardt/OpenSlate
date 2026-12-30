/**
 * How the clock stays readable on any photo (#178). Numbers only, so the
 * contrast is tested against the theme colors (legibility.test.ts).
 *
 * A flat black scrim sits behind the clock box (time and date) only, with
 * some padding around the digits, so the rest of the photo keeps its
 * brightness. The time and date are the white token at full opacity.
 *
 * The rule: against a pure white photo (the worst case) the white digits on
 * the scrimmed area must reach WCAG AA for text, 4.5:1.
 */

/** Opacity of the black scrim behind the clock box. */
export const CLOCK_SCRIM_OPACITY = 0.6

/** Space the scrim reaches past the digits, in points (the burn-in margin is larger, so it stays on screen). */
export const CLOCK_SCRIM_PADDING = { horizontal: 24, vertical: 14 } as const
export const CLOCK_SCRIM_RADIUS = 28

/** Opacity of the (lighter) scrim over the whole photo: it only calms the picture. */
export const PHOTO_SCRIM_OPACITY = 0.2

/** The date's opacity over a photo: full, so it passes the same contrast as the time. */
export const DATE_OPACITY_ON_PHOTO = 1

/** The small lines of the Today band, on the same panel as the clock: 4.5:1 or more on a white photo. */
export const BAND_LABEL_OPACITY = 0.85
