// @vitest-environment jsdom
/**
 * Screensaver overlay wiring (#179): the mute toggle is its own control, so a
 * tap on it never dismisses the overlay; it shows only for a video and not
 * with Reduce Motion; and it flips the sound the layers are given.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { SCREENSAVER_DEFAULTS } from '../../lib/screensaver/settings'
import type { Slide } from '../../lib/screensaver/slideshow'
import { BURN_IN_MARGIN, burnInPosition } from '../../lib/screensaver/burnin'
import { byTestId, mount } from '../testing/mount'
import { layout } from '../testing/rn-dom-mock'

const state = vi.hoisted(() => ({
  reduceMotion: false,
  current: null as Slide | null,
  layerProps: null as null | { muted: boolean; playVideos: boolean },
}))

vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
vi.mock('react-native-safe-area-context', async () => ({ SafeAreaInsetsContext: (await import('react')).createContext(null) }))
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('expo-status-bar', () => ({ setStatusBarHidden: () => {} }))
vi.mock('../../theme', () => ({
  MIN_TAP_TARGET: 44,
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }) }),
}))
vi.mock('../../hooks/useReduceMotion', () => ({ useReduceMotion: () => state.reduceMotion }))
vi.mock('../../hooks/useScreensaverPlaylist', () => ({ useScreensaverPlaylist: () => ({ entries: [], arrange: (l: unknown) => l, loading: false }) }))
vi.mock('../../hooks/useSlideshow', () => ({
  useSlideshow: () => ({ current: state.current, next: null, reportFailed: () => {}, reportVideoEnded: () => {} }),
}))
vi.mock('./SlideshowLayers', () => ({
  SlideshowLayers: (props: { muted: boolean; playVideos: boolean }) => {
    state.layerProps = props
    return null
  },
}))

const { Screensaver } = await import('./Screensaver')
const { SafeAreaInsetsContext } = await import('react-native-safe-area-context')

const photo: Slide = { id: 'p', uri: 'file:///photos/p.jpg', caption: null, kind: 'photo', durationSeconds: null }
const video: Slide = { id: 'v', uri: 'file:///photos/v.mov', caption: null, kind: 'video', durationSeconds: 9 }

const settings = { ...SCREENSAVER_DEFAULTS, enabled: true, source: 'photos' as const }
function overlay(onDismiss = vi.fn()) {
  const m = mount(createElement(Screensaver, { visible: true, tz: 'UTC', settings, onDismiss, onDismissed: () => {} }))
  return { m, onDismiss }
}
const toggle = (host: HTMLElement) => byTestId(host, 'screensaver-mute-toggle')

beforeEach(() => {
  state.reduceMotion = false
  state.current = video
  state.layerProps = null
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe('Screensaver mute toggle', () => {
  it('is a button that starts as "Unmute video" and only a video shows it', () => {
    const { m } = overlay()
    const t = toggle(m.host)!
    expect(t).not.toBeNull()
    expect(t.getAttribute('role')).toBe('button')
    expect(t.getAttribute('aria-label')).toBe('Unmute video')
    expect(state.layerProps?.muted).toBe(true)
    m.unmount()

    state.current = photo
    const p = overlay()
    expect(toggle(p.m.host)).toBeNull()
    p.m.unmount()
  })

  it('a tap flips the sound and does NOT dismiss the overlay', () => {
    const { m, onDismiss } = overlay()
    const t = toggle(m.host)!
    m.act(() => t.click())
    expect(onDismiss).not.toHaveBeenCalled()
    expect(toggle(m.host)!.getAttribute('aria-label')).toBe('Mute video')
    expect(state.layerProps?.muted).toBe(false)
    m.act(() => toggle(m.host)!.click())
    expect(onDismiss).not.toHaveBeenCalled()
    expect(state.layerProps?.muted).toBe(true)
    m.unmount()
  })

  it('a touch ending on the toggle does not reach the dismiss button either', () => {
    const { m, onDismiss } = overlay()
    const dismiss = byTestId(m.host, 'screensaver-overlay')!
    const t = toggle(m.host)!
    // The toggle is a sibling of the dismiss button, not inside it, so a touch on one never bubbles to the other.
    expect(dismiss.contains(t)).toBe(false)
    expect(t.contains(dismiss)).toBe(false)
    m.act(() => t.dispatchEvent(new Event('touchend', { bubbles: true })))
    expect(onDismiss).not.toHaveBeenCalled()
    m.unmount()
  })

  it('a tap on the rest of the overlay still dismisses it', () => {
    const { m, onDismiss } = overlay()
    m.act(() => byTestId(m.host, 'screensaver-overlay')!.click())
    expect(onDismiss).toHaveBeenCalledOnce()
    m.unmount()
  })

  it('is hidden with Reduce Motion (the video does not play), and videos are told not to play', () => {
    state.reduceMotion = true
    const { m } = overlay()
    expect(toggle(m.host)).toBeNull()
    expect(state.layerProps?.playVideos).toBe(false)
    m.unmount()
  })

  it('every showing starts muted again', () => {
    const first = overlay()
    first.m.act(() => toggle(first.m.host)!.click())
    expect(state.layerProps?.muted).toBe(false)
    first.m.unmount()
    const second = overlay()
    expect(state.layerProps?.muted).toBe(true)
    expect(toggle(second.m.host)!.getAttribute('aria-label')).toBe('Unmute video')
    second.m.unmount()
  })
})

// The clock look (#333).

type Style = Record<string, unknown>
const styleOf = (el: HTMLElement | null): Style => JSON.parse(el?.getAttribute('data-style') ?? '{}')
const timeStyle = (host: HTMLElement) => styleOf(byTestId(host, 'screensaver-clock-time'))
const dateStyle = (host: HTMLElement) => styleOf(byTestId(host, 'screensaver-clock-date'))
const scrimStyle = (host: HTMLElement) => styleOf(byTestId(host, 'screensaver-clock-scrim'))
const clockTransform = (host: HTMLElement) => {
  const t = (styleOf(byTestId(host, 'screensaver-clock')).transform as { translateX?: number; translateY?: number }[]) ?? []
  return { x: t.find((e) => e.translateX !== undefined)?.translateX, y: t.find((e) => e.translateY !== undefined)?.translateY }
}

/** Mount the overlay with `patch` over the defaults, tell it the screen and clock sizes, and return it. */
function look(patch: Partial<typeof SCREENSAVER_DEFAULTS> = {}, o: { insets?: { left: number; top: number; right: number; bottom: number }; screen?: [number, number]; box?: [number, number] } = {}) {
  const s = { ...SCREENSAVER_DEFAULTS, enabled: true, ...patch }
  const el = createElement(Screensaver, { visible: true, tz: 'UTC', settings: s, onDismiss: () => {}, onDismissed: () => {} })
  const m = mount(o.insets ? createElement(SafeAreaInsetsContext.Provider, { value: { ...o.insets } }, el) : el)
  const [w, h] = o.screen ?? [1024, 768]
  const [bw, bh] = o.box ?? [300, 150]
  m.act(() => layout(byTestId(m.host, 'screensaver-area')!, w, h))
  m.act(() => layout(byTestId(m.host, 'screensaver-clock')!, bw, bh))
  return m
}

describe('Screensaver clock look: the defaults are today\'s overlay', () => {
  beforeEach(() => {
    state.current = null
  })

  it('alone on black: 144 pt time, 32 pt date at 85 percent, no scrim, no halo', () => {
    const m = look()
    expect(timeStyle(m.host)).toMatchObject({ fontSize: 144, opacity: 1 })
    expect(timeStyle(m.host).textShadowRadius).toBeUndefined()
    expect(dateStyle(m.host)).toMatchObject({ fontSize: 32, marginTop: 8, opacity: 0.85 })
    expect(byTestId(m.host, 'screensaver-clock-scrim')).toBeNull()
    m.unmount()
  })

  it('over a photo: 104 pt time, 30 pt date, the 60 percent panel and the soft halo', () => {
    state.current = photo
    const m = look({ source: 'photos' })
    expect(timeStyle(m.host)).toMatchObject({ fontSize: 104, fontWeight: '300', opacity: 1, textShadowColor: 'black', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 8 })
    expect(dateStyle(m.host)).toMatchObject({ fontSize: 30, marginTop: 4, opacity: 1, textShadowRadius: 8 })
    expect(scrimStyle(m.host)).toMatchObject({ opacity: 0.6, top: -14, bottom: -14, left: -24, right: -24, borderRadius: 28 })
    m.unmount()
  })

  it('the automatic clock sits where the burn-in schedule puts it, 40 pt from the edges (no safe-area change)', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'))
    try {
      const m = look({}, { insets: { left: 62, top: 59, right: 62, bottom: 34 } })
      const pos = burnInPosition(Date.now())
      expect(clockTransform(m.host)).toEqual({
        x: BURN_IN_MARGIN + pos.x * (1024 - 300 - 2 * BURN_IN_MARGIN),
        y: BURN_IN_MARGIN + pos.y * (768 - 150 - 2 * BURN_IN_MARGIN),
      })
      m.unmount()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Screensaver clock look: the options', () => {
  beforeEach(() => {
    state.current = null
  })

  it('size scales the fonts', () => {
    const m = look({ clockScalePercent: 150 })
    expect(timeStyle(m.host).fontSize).toBe(216)
    expect(dateStyle(m.host).fontSize).toBe(48)
    m.unmount()
  })

  it('text transparency lowers the time and the date together', () => {
    const m = look({ clockTextTransparency: 50 })
    expect(timeStyle(m.host).opacity).toBe(0.5)
    expect(dateStyle(m.host).opacity).toBeCloseTo(0.425)
    m.unmount()
  })

  it('shadow Off removes the halo and Strong makes it bigger (over a photo)', () => {
    state.current = photo
    const off = look({ source: 'photos', clockShadow: 'off' })
    expect(timeStyle(off.host).textShadowRadius).toBeUndefined()
    off.unmount()
    const strong = look({ source: 'photos', clockShadow: 'strong' })
    expect(timeStyle(strong.host).textShadowRadius).toBe(16)
    strong.unmount()
  })

  it('background transparency sets the panel opacity over a photo', () => {
    state.current = photo
    const m = look({ source: 'photos', clockBackgroundTransparency: 100 })
    expect(scrimStyle(m.host).opacity).toBe(0)
    m.unmount()
  })

  it('a pinned clock sits in its place of the grid, and stays there across burn-in steps', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'))
    try {
      const m = look({ clockPosition: 'bottom-right' })
      const expected = { x: 1024 - 300 - BURN_IN_MARGIN, y: 768 - 150 - BURN_IN_MARGIN }
      expect(clockTransform(m.host)).toEqual(expected)
      m.act(() => vi.advanceTimersByTime(9 * 60_000))
      expect(clockTransform(m.host)).toEqual(expected)
      m.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    ['top-left', 40, 40],
    ['top-center', 362, 40],
    ['middle-center', 362, 309],
    ['bottom-left', 40, 578],
  ])('pinned %s', (position, x, y) => {
    const m = look({ clockPosition: position as 'top-left' })
    expect(clockTransform(m.host)).toEqual({ x, y })
    m.unmount()
  })

  it('a pinned clock stays inside the safe area of a phone in landscape', () => {
    const insets = { left: 62, top: 0, right: 62, bottom: 21 }
    const topLeft = look({ clockPosition: 'top-left' }, { insets, screen: [852, 393], box: [300, 150] })
    expect(clockTransform(topLeft.host)).toEqual({ x: 62, y: 40 })
    topLeft.unmount()
    const bottomRight = look({ clockPosition: 'bottom-right' }, { insets, screen: [852, 393], box: [300, 150] })
    expect(clockTransform(bottomRight.host)).toEqual({ x: 852 - 300 - 62, y: 393 - 150 - 40 })
    bottomRight.unmount()
  })

  it('a pinned clock stays inside the safe area of a phone in portrait', () => {
    const insets = { left: 0, top: 59, right: 0, bottom: 34 }
    const m = look({ clockPosition: 'top-center' }, { insets, screen: [393, 852], box: [200, 150] })
    expect(clockTransform(m.host)).toEqual({ x: 96.5, y: 59 })
    m.unmount()
  })

  it('the clock is not re-placed by the minute tick when pinned: the style numbers stay the same', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'))
    try {
      const m = look({ clockPosition: 'middle-right', clockScalePercent: 120 })
      const before = timeStyle(m.host)
      m.act(() => vi.advanceTimersByTime(60_000))
      expect(timeStyle(m.host)).toEqual(before)
      m.unmount()
    } finally {
      vi.useRealTimers()
    }
  })
})
