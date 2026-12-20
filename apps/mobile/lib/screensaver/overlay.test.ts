import { describe, expect, it } from 'vitest'
import { SCREENSAVER_MODAL_PROPS, overlayAnnouncement, overlayWiring } from './overlay'

describe('overlayWiring', () => {
  it('mounts the Modal and hides the status bar exactly while shown', () => {
    expect(overlayWiring({ shown: true })).toEqual({ mounted: true, statusBarHidden: true })
    expect(overlayWiring({ shown: false })).toEqual({ mounted: false, statusBarHidden: false })
  })
})

describe('SCREENSAVER_MODAL_PROPS', () => {
  it('is a transparent full-screen fade Modal over the navigation content (not over other modals: those block it)', () => {
    expect(SCREENSAVER_MODAL_PROPS).toMatchObject({
      transparent: true,
      animationType: 'fade',
      presentationStyle: 'overFullScreen',
    })
  })

  it('allows every orientation (a wall iPad can be mounted either way)', () => {
    expect([...SCREENSAVER_MODAL_PROPS.supportedOrientations].sort()).toEqual(
      ['landscape', 'landscape-left', 'landscape-right', 'portrait', 'portrait-upside-down'].sort()
    )
  })
})

describe('overlayAnnouncement', () => {
  it('reads the time, the date and how to dismiss', () => {
    expect(overlayAnnouncement('9:05 PM', 'Saturday, December 5')).toBe(
      'Screensaver. 9:05 PM, Saturday, December 5. Double tap to dismiss.'
    )
  })
})
