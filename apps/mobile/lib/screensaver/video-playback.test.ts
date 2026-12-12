import { describe, expect, it } from 'vitest'
import { muteToggleLabel, videoShouldPlay } from './video-playback'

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

describe('muteToggleLabel', () => {
  it('names the action, not the state', () => {
    expect(muteToggleLabel(true)).toBe('Unmute video')
    expect(muteToggleLabel(false)).toBe('Mute video')
  })
})
