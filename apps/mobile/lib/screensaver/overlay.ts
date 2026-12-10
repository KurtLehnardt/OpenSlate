/**
 * How the overlay is put on screen, as data, so the wiring can be tested
 * without React Native.
 *
 * The overlay is a React Native Modal, not an absolutely positioned View. A
 * View in the app tree sits UNDER every native modal and RN Modal (the PIN
 * prompt, the member picker, form sheets), which would leave a sheet visible
 * over a "screensaver". A transparent over-full-screen Modal is presented
 * above them.
 *
 * A Modal is its own native window, so touches inside it do NOT reach the
 * root view's onTouchStartCapture (components/display/ScreensaverProvider).
 * The overlay therefore dismisses itself from its own touch handlers.
 */
import type { IdleSnapshot } from './idle'

export const SCREENSAVER_MODAL_PROPS = {
  transparent: true,
  animationType: 'fade',
  presentationStyle: 'overFullScreen',
  // Android: draw under the status bar too.
  statusBarTranslucent: true,
  supportedOrientations: ['portrait', 'portrait-upside-down', 'landscape', 'landscape-left', 'landscape-right'],
} as const

export interface OverlayWiring {
  /** The Modal is mounted (and visible). */
  mounted: boolean
  /** The status bar is hidden while the overlay shows. */
  statusBarHidden: boolean
}

/** What the screen shows for a store snapshot. */
export function overlayWiring(snapshot: Pick<IdleSnapshot, 'shown'>): OverlayWiring {
  return { mounted: snapshot.shown, statusBarHidden: snapshot.shown }
}

/** The text VoiceOver announces once, when the overlay appears. */
export function overlayAnnouncement(time: string, date: string): string {
  return `Screensaver. ${time}, ${date}. Double tap to dismiss.`
}
