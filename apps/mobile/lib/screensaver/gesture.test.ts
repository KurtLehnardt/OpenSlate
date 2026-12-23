import { describe, expect, it } from 'vitest'
import {
  ANDROID_ACTIVATE,
  SCREENSAVER_ACTION_NAMES,
  SWIPE_MIN_DISTANCE,
  TAP_SLOP,
  actionMeaning,
  classifyTouch,
  screensaverActions,
  slideAnnouncement,
} from './gesture'

describe('classifyTouch', () => {
  it('a touch that stays put is a tap, and so is a little drift', () => {
    expect(classifyTouch(0, 0)).toBe('tap')
    expect(classifyTouch(6, -8)).toBe('tap')
    expect(classifyTouch(-12, 12)).toBe('tap')
    expect(classifyTouch(TAP_SLOP, 0)).toBe('tap')
  })

  it('a swipe to the left is next, to the right is previous', () => {
    expect(classifyTouch(-120, 4)).toBe('next')
    expect(classifyTouch(120, -4)).toBe('previous')
    expect(classifyTouch(-SWIPE_MIN_DISTANCE, 0)).toBe('next')
    expect(classifyTouch(SWIPE_MIN_DISTANCE, 0)).toBe('previous')
  })

  it('a swipe with a bit of sideways wobble is still a swipe', () => {
    expect(classifyTouch(-100, 45)).toBe('next')
    expect(classifyTouch(100, 50)).toBe('previous')
  })

  it('vertical and diagonal drags are ignored: neither a swipe nor a tap', () => {
    expect(classifyTouch(0, 150)).toBe('ignore')
    expect(classifyTouch(0, -150)).toBe('ignore')
    expect(classifyTouch(10, 300)).toBe('ignore')
    expect(classifyTouch(-80, 100)).toBe('ignore')
    expect(classifyTouch(90, 90)).toBe('ignore')
  })

  it('a move too long for a tap and too short for a swipe is ignored', () => {
    expect(classifyTouch(TAP_SLOP + 4, 0)).toBe('ignore')
    expect(classifyTouch(SWIPE_MIN_DISTANCE - 1, 0)).toBe('ignore')
    expect(classifyTouch(0, TAP_SLOP + 1)).toBe('ignore')
  })

  it('a drag that wandered past the tap area and came back is not a tap', () => {
    expect(classifyTouch(2, 1, 5)).toBe('tap')
    expect(classifyTouch(2, 1, TAP_SLOP)).toBe('tap')
    expect(classifyTouch(2, 1, TAP_SLOP + 1)).toBe('ignore')
    expect(classifyTouch(0, 0, 300)).toBe('ignore')
    // A swipe is still a swipe whatever the travel.
    expect(classifyTouch(-120, 0, 120)).toBe('next')
  })

  it('nonsense numbers are ignored', () => {
    expect(classifyTouch(NaN, 0)).toBe('ignore')
    expect(classifyTouch(0, Infinity)).toBe('ignore')
  })

  it('the tap area is smaller than the swipe distance, so no move is both', () => {
    expect(TAP_SLOP).toBeLessThan(SWIPE_MIN_DISTANCE)
  })
})

describe('VoiceOver actions', () => {
  it('offer Next photo, Previous photo and Close screensaver while there is something to browse', () => {
    expect(screensaverActions(true).map((a) => a.label)).toEqual(['Next photo', 'Previous photo', 'Close screensaver'])
  })

  it('offer only Close screensaver with nothing to browse', () => {
    expect(screensaverActions(false).map((a) => a.label)).toEqual(['Close screensaver'])
  })

  it('the action names are plain words (they are what VoiceOver and braille read)', () => {
    expect(Object.values(SCREENSAVER_ACTION_NAMES)).toEqual(['Next photo', 'Previous photo', 'Close screensaver'])
    for (const a of screensaverActions(true)) expect(a.name).toBe(a.label)
  })

  it('only Android is offered the activate action (iOS would read it out as a custom action)', () => {
    expect(screensaverActions(true, 'android')[0]).toEqual({ name: 'activate' })
    expect(screensaverActions(false, 'android').map((a) => a.name)).toEqual(['activate', 'Close screensaver'])
    expect(screensaverActions(true, 'ios').some((a) => a.name === 'activate')).toBe(false)
    expect(screensaverActions(true).some((a) => a.name === 'activate')).toBe(false)
  })

  it('the announcement after a Next or Previous says Video for a video, and the caption when there is one', () => {
    expect(slideAnnouncement('photo', null)).toBe('Photo')
    expect(slideAnnouncement('video', null)).toBe('Video')
    expect(slideAnnouncement('video', 'Beach day')).toBe('Video. Beach day')
  })

  it('each action does what it says', () => {
    expect(actionMeaning(SCREENSAVER_ACTION_NAMES.next)).toBe('next')
    expect(actionMeaning(SCREENSAVER_ACTION_NAMES.previous)).toBe('previous')
    expect(actionMeaning(SCREENSAVER_ACTION_NAMES.dismiss)).toBe('tap')
    expect(actionMeaning('something-else')).toBe('ignore')
    expect(actionMeaning(ANDROID_ACTIVATE)).toBe('tap')
  })
})
