import { describe, expect, it } from 'vitest'
import { WIDE_CLOCK_PERCENT, muteTogglePlace, muteToggleLabel, showMuteToggle, videoShouldPlay } from './video-playback'

const ok = { allowed: true, appActive: true, ready: true, leaving: false }

describe('videoShouldPlay', () => {
  it('plays only when allowed, in the foreground, loaded and not leaving', () => {
    expect(videoShouldPlay(ok)).toBe(true)
    expect(videoShouldPlay({ ...ok, allowed: false })).toBe(false)
    expect(videoShouldPlay({ ...ok, appActive: false })).toBe(false)
    expect(videoShouldPlay({ ...ok, ready: false })).toBe(false)
    expect(videoShouldPlay({ ...ok, leaving: true })).toBe(false)
  })
})

describe('showMuteToggle', () => {
  it('shows for a playing video only: not for a photo, not with Reduce Motion', () => {
    expect(showMuteToggle({ isVideo: true, reduceMotion: false })).toBe(true)
    expect(showMuteToggle({ isVideo: true, reduceMotion: true })).toBe(false)
    expect(showMuteToggle({ isVideo: false, reduceMotion: false })).toBe(false)
  })
})

describe('muteToggleLabel', () => {
  it('names the action, not the state', () => {
    expect(muteToggleLabel(true)).toBe('Unmute video')
    expect(muteToggleLabel(false)).toBe('Mute video')
  })
})

describe('muteTogglePlace', () => {
  it('is at the bottom right, and moves left for a clock pinned to the bottom right', () => {
    expect(muteTogglePlace('auto')).toBe('right')
    expect(muteTogglePlace('top-right')).toBe('right')
    expect(muteTogglePlace('bottom-left')).toBe('right')
    expect(muteTogglePlace('bottom-right')).toBe('left')
    expect(muteTogglePlace('bottom-right', 50)).toBe('left')
  })

  it('treats a wide clock pinned bottom-centre like bottom-right', () => {
    expect(muteTogglePlace('bottom-center', 100)).toBe('right')
    expect(muteTogglePlace('bottom-center', WIDE_CLOCK_PERCENT - 10)).toBe('right')
    expect(muteTogglePlace('bottom-center', WIDE_CLOCK_PERCENT)).toBe('left')
    expect(muteTogglePlace('bottom-center', 200)).toBe('left')
    expect(muteTogglePlace('middle-center', 200)).toBe('right')
  })
})
