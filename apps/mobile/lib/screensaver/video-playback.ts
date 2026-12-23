/**
 * When the screensaver's video player may run (#179), pure so the rule is
 * tested and the view only applies it.
 *
 * The player plays only while the video is the slide on screen, the app is in
 * the foreground, videos are allowed (not Reduce Motion) and the file has
 * loaded. Anything else pauses it: a paused player costs no decoding, and the
 * whole player is released when the layer unmounts (overlay hidden, or the
 * slideshow moved on).
 */
export interface PlaybackInputs {
  /** Videos play at all (false with Reduce Motion: the first frame stays still). */
  allowed: boolean
  /** The app is in the foreground. */
  appActive: boolean
  /** The player reported it is ready. */
  ready: boolean
  /** The slideshow is already moving to the next photo: this video only fades out. */
  leaving: boolean
}

export function videoShouldPlay(i: PlaybackInputs): boolean {
  return i.allowed && i.appActive && i.ready && !i.leaving
}

/**
 * Whether the mute toggle is on screen: only while a video is the slide, and
 * not with Reduce Motion (videos then do not play, so there is no sound to switch).
 */
export function showMuteToggle(inputs: { isVideo: boolean; reduceMotion: boolean }): boolean {
  return inputs.isVideo && !inputs.reduceMotion
}

/** The accessibility label of the mute toggle for the current state. */
export function muteToggleLabel(muted: boolean): string {
  return muted ? 'Unmute video' : 'Mute video'
}

/** Hint under the label. */
export const MUTE_TOGGLE_HINT = 'Changes the sound of the video without closing the screensaver'

/** A clock at or above this size (percent) pinned bottom-centre is wide enough to reach a corner. */
export const WIDE_CLOCK_PERCENT = 150

/**
 * Which bottom corner the mute toggle sits in. It is at the bottom right,
 * except when the clock is pinned to the bottom right, or pinned bottom-centre
 * and large enough to reach a corner: then it moves to the bottom left, so the
 * two never share a corner. (The automatic clock visits every corner in turn;
 * it never takes touches, and the toggle is drawn above it.)
 */
export function muteTogglePlace(clockPosition: string, clockScalePercent = 100): 'left' | 'right' {
  if (clockPosition === 'bottom-right') return 'left'
  return clockPosition === 'bottom-center' && clockScalePercent >= WIDE_CLOCK_PERCENT ? 'left' : 'right'
}
