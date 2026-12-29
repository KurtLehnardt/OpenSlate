/**
 * How the overlay is put on screen, as data, so the wiring can be tested
 * without React Native.
 *
 * The overlay is a React Native Modal, not an absolutely positioned View, so
 * it covers the navigation content and the tab bar (a View in the app tree
 * would sit under native stack headers and sheets' presenting controllers).
 *
 * It is NOT presented over other modals. iOS presents one modal view
 * controller at a time and refuses a second, so while a sheet, another RN
 * Modal or a modal route is up the idle machine is blocked and the overlay is
 * never shown (lib/screensaver/presented.ts). Conversely, something asking to
 * present while the overlay is up dismisses the overlay first.
 *
 * A Modal is its own native window, but React Native dispatches touches along
 * the component parents: a touch inside a Modal DOES reach the handlers of its
 * ancestors in the tree. So the overlay is rendered beside the root view that
 * listens with onTouchStartCapture, not inside it
 * (components/display/ScreensaverProvider), and dismisses itself from its own
 * touch handlers.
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
