/**
 * What a touch on the screensaver means, as pure numbers (so the rule is
 * tested and the overlay only applies it).
 *
 * Only a tap closes the screensaver. A swipe to the left shows the next photo
 * or video, a swipe to the right the one before, and neither closes it.
 *
 * - A tap is a touch that ends within TAP_SLOP points of where it began on both
 *   axes together. A little drift of a finger is still a tap.
 * - A swipe is a touch that moves at least SWIPE_MIN_DISTANCE points sideways,
 *   and mostly sideways (at least twice as far as it moved up or down).
 * - Anything else is ignored: it neither closes the screensaver nor changes
 *   the photo. That includes every vertical drag, a diagonal one, and a move
 *   that is too long for a tap and too short for a swipe. This is a choice:
 *   a wall display is brushed past by hands and sleeves, and a drag that was
 *   not clearly a tap should not end the screensaver.
 */

/** A touch that ends this close (in points, straight-line) to where it began is a tap. */
export const TAP_SLOP = 20

/** A swipe moves at least this far sideways, in points. */
export const SWIPE_MIN_DISTANCE = 40

/** A swipe is at least this many times as far sideways as it is up or down. */
export const SWIPE_DOMINANCE = 2

export type TouchMeaning = 'tap' | 'next' | 'previous' | 'ignore'

/**
 * What a touch that moved (dx, dy) points between its start and its end means. Left (negative dx) is next.
 * `travel` is the farthest the finger ever was from where it began (default: the distance at the end).
 * A touch that wandered farther than a tap allows and came back is not a tap: a scrub is not a request to close.
 */
export function classifyTouch(dx: number, dy: number, travel = 0): TouchMeaning {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(travel)) return 'ignore'
  const ax = Math.abs(dx)
  const ay = Math.abs(dy)
  if (ax >= SWIPE_MIN_DISTANCE && ax >= SWIPE_DOMINANCE * ay) return dx < 0 ? 'next' : 'previous'
  if (Math.hypot(dx, dy) <= TAP_SLOP && travel <= TAP_SLOP) return 'tap'
  return 'ignore'
}

/**
 * The custom VoiceOver actions of the screensaver (swiping is a gesture VoiceOver keeps for itself).
 * The name is the text VoiceOver and braille read out (the native side uses the name, not the label), so it is plain words.
 */
export const SCREENSAVER_ACTION_NAMES = { next: 'Next photo', previous: 'Previous photo', dismiss: 'Close screensaver' } as const

/** Android only: the action TalkBack's double tap sends (a click). iOS would list it as a custom action, so it is not offered there. */
export const ANDROID_ACTIVATE = 'activate'

/** The actions to offer: Next and Previous only while there is something to browse; Close always. */
export function screensaverActions(canBrowse: boolean, platform: string = 'ios'): { name: string; label?: string }[] {
  const close = { name: SCREENSAVER_ACTION_NAMES.dismiss, label: SCREENSAVER_ACTION_NAMES.dismiss }
  const browse = canBrowse
    ? [
        { name: SCREENSAVER_ACTION_NAMES.next, label: SCREENSAVER_ACTION_NAMES.next },
        { name: SCREENSAVER_ACTION_NAMES.previous, label: SCREENSAVER_ACTION_NAMES.previous },
      ]
    : []
  return platform === 'android' ? [{ name: ANDROID_ACTIVATE }, ...browse, close] : [...browse, close]
}

/** What a VoiceOver action name does. */
export function actionMeaning(name: string): TouchMeaning {
  if (name === SCREENSAVER_ACTION_NAMES.next) return 'next'
  if (name === SCREENSAVER_ACTION_NAMES.previous) return 'previous'
  if (name === SCREENSAVER_ACTION_NAMES.dismiss || name === ANDROID_ACTIVATE) return 'tap'
  return 'ignore'
}

/** How long after a VoiceOver Next or Previous action the change is announced, in ms. */
export const ANNOUNCE_WINDOW_MS = 3000

/** What VoiceOver says once the slide a Next or Previous action asked for is showing. */
export function slideAnnouncement(kind: 'photo' | 'video', caption: string | null): string {
  const what = kind === 'video' ? 'Video' : 'Photo'
  return caption ? `${what}. ${caption}` : what
}
