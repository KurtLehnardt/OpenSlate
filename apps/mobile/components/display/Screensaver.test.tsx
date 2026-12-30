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
import { BURN_IN_MARGIN, burnInPosition, burnInStep } from '../../lib/screensaver/burnin'
import { PIN_DRIFT, pinnedDrift } from '../../lib/screensaver/clock-look'
import { byTestId, mount } from '../testing/mount'
import { accessibilityAction, accessibilityEscape, accessibilityTap, layout, reactNativeMock } from '../testing/rn-dom-mock'

const state = vi.hoisted(() => ({
  reduceMotion: false,
  motionReady: true,
  current: null as Slide | null,
  layerProps: null as null | { muted: boolean; playVideos: boolean; fadeMs: number; motion?: string; motionMs?: number },
  next: null as Slide | null,
  showNext: vi.fn(),
  showPrevious: vi.fn(),
  touchStart: vi.fn(),
  touchEnd: vi.fn(),
  slideshowArgs: null as null | unknown[],
}))

vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
vi.mock('react-native-safe-area-context', async () => ({ SafeAreaInsetsContext: (await import('react')).createContext(null) }))
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('expo-status-bar', () => ({ setStatusBarHidden: () => {} }))
vi.mock('../../theme', () => ({
  MIN_TAP_TARGET: 44,
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }) }),
}))
vi.mock('../../hooks/useReduceMotion', () => ({
  useReduceMotion: () => state.reduceMotion,
  useReduceMotionState: () => ({ reduceMotion: state.reduceMotion, ready: state.motionReady }),
}))
vi.mock('../../hooks/useScreensaverPlaylist', () => ({ useScreensaverPlaylist: () => ({ entries: [], arrange: (l: unknown) => l, loading: false }) }))
vi.mock('../../hooks/useSlideshow', () => ({
  useSlideshow: (...args: unknown[]) => {
    state.slideshowArgs = args
    return {
      current: state.current,
      next: state.next,
      reportFailed: () => {},
      reportVideoEnded: () => {},
      showNext: state.showNext,
      showPrevious: state.showPrevious,
      touchStart: state.touchStart,
      touchEnd: state.touchEnd,
    }
  },
}))
vi.mock('./SlideshowLayers', () => ({
  SlideshowLayers: (props: { muted: boolean; playVideos: boolean; fadeMs: number; motion?: string; motionMs?: number }) => {
    state.layerProps = props
    return null
  },
}))

// Its own test is components/display/screensaver-countdown.test.tsx.
vi.mock('./ScreensaverCountdown', () => ({ ScreensaverCountdown: () => null }))
// The band is off here; it has its own test, today-band.test.tsx.
vi.mock('./TodayBand', () => ({ NO_BAND: { lift: 0, spoken: null }, TodayBand: () => null }))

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

/** A touch event as React Native reports it: the page position, and the fingers still down after it. */
function touch(el: HTMLElement, type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel', x: number, y: number, down = type === 'touchend' || type === 'touchcancel' ? 0 : 1) {
  el.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { pageX: x, pageY: y, touches: Array.from({ length: down }, () => ({})) }))
}
/** A finger down at (x, y) and up at (x + dx, y + dy), on the dismiss surface. */
function drag(m: { host: HTMLElement; act: (fn: () => void) => void }, x: number, y: number, dx: number, dy: number) {
  const surface = byTestId(m.host, 'screensaver-overlay')!
  m.act(() => touch(surface, 'touchstart', x, y))
  m.act(() => touch(surface, 'touchend', x + dx, y + dy))
}
const tap = (m: { host: HTMLElement; act: (fn: () => void) => void }, x: number, y: number) => drag(m, x, y, 0, 0)

beforeEach(() => {
  state.reduceMotion = false
  state.motionReady = true
  state.current = video
  state.next = null
  state.layerProps = null
  state.slideshowArgs = null
  state.showNext.mockClear()
  state.showPrevious.mockClear()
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

  it('a touch on the toggle (start to end) does not reach the dismiss surface, and does not end the screensaver', () => {
    const { m, onDismiss } = overlay()
    const dismiss = byTestId(m.host, 'screensaver-overlay')!
    const t = toggle(m.host)!
    // The toggle is a sibling of the dismiss surface, not inside it, so a touch on one never bubbles to the other.
    expect(dismiss.contains(t)).toBe(false)
    expect(t.contains(dismiss)).toBe(false)
    m.act(() => touch(t, 'touchstart', 900, 700))
    m.act(() => touch(t, 'touchend', 900, 700))
    m.act(() => t.click())
    expect(onDismiss).not.toHaveBeenCalled()
    m.unmount()
  })

  it('a tap on the rest of the overlay still dismisses it', () => {
    const { m, onDismiss } = overlay()
    tap(m, 300, 300)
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

  it('the toggle is a 44 pt target at least, inside the safe area, and says whether the sound is on', () => {
    const insets = { left: 20, top: 24, right: 20, bottom: 34 }
    const m = mount(
      createElement(
        SafeAreaInsetsContext.Provider,
        { value: insets },
        createElement(Screensaver, { visible: true, tz: 'UTC', settings, onDismiss: () => {}, onDismissed: () => {} })
      )
    )
    const t = toggle(m.host)!
    const st = styleOf(t)
    expect(st.width).toBe(52)
    expect(st.height).toBe(52)
    expect(Number(st.width)).toBeGreaterThanOrEqual(44)
    expect(st).toMatchObject({ bottom: 50, right: 36 }) // the inset plus 16, never less than 32
    expect(Number(st.bottom)).toBeGreaterThanOrEqual(insets.bottom)
    expect(t.getAttribute('aria-selected')).toBe('false') // muted: the sound is off
    m.act(() => t.click())
    expect(toggle(m.host)!.getAttribute('aria-selected')).toBe('true')
    m.unmount()
  })

  it('moves to the bottom left when the clock is pinned to the bottom right, and stays right for every other place', () => {
    for (const pos of ['bottom-right', 'bottom-left', 'top-right', 'auto', 'bottom-center'] as const) {
      const m = mount(createElement(Screensaver, { visible: true, tz: 'UTC', settings: { ...settings, clockPosition: pos }, onDismiss: () => {}, onDismissed: () => {} }))
      const st = styleOf(toggle(m.host))
      if (pos === 'bottom-right') {
        expect(st.left).toBe(32)
        expect(st.right).toBeUndefined()
      } else {
        expect(st.right).toBe(32)
        expect(st.left).toBeUndefined()
      }
      m.unmount()
    }
  })

  it('starts muted unless "Play videos muted" is off, then each showing starts from the setting', () => {
    for (const videosMuted of [true, false]) {
      const m = mount(createElement(Screensaver, { visible: true, tz: 'UTC', settings: { ...settings, videosMuted }, onDismiss: () => {}, onDismissed: () => {} }))
      expect(state.layerProps?.muted).toBe(videosMuted)
      expect(toggle(m.host)!.getAttribute('aria-label')).toBe(videosMuted ? 'Unmute video' : 'Mute video')
      m.act(() => toggle(m.host)!.click())
      expect(state.layerProps?.muted).toBe(!videosMuted)
      m.unmount()
    }
    // The toggle changed only that showing: the next one starts from the setting again.
    const again = mount(createElement(Screensaver, { visible: true, tz: 'UTC', settings, onDismiss: () => {}, onDismissed: () => {} }))
    expect(state.layerProps?.muted).toBe(true)
    again.unmount()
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
  const t = (styleOf(byTestId(host, 'screensaver-clock')).transform as { translateX?: number; translateY?: number; scale?: number }[]) ?? []
  return { x: t.find((e) => e.translateX !== undefined)?.translateX, y: t.find((e) => e.translateY !== undefined)?.translateY }
}
// The scale is on the plain child, never in the Animated.View's (native driver) transform.
const clockScale = (host: HTMLElement) =>
  ((styleOf(byTestId(host, 'screensaver-clock-fit')).transform as { scale?: number }[] | undefined)?.find((e) => e.scale !== undefined) ?? {}).scale

/** Where a pinned clock goes: the safe margin plus room for its hop, then the hop of the current burn-in step. */
function pinnedAt(place: { x: number; y: number }, screen: [number, number], box: [number, number], insets = { left: 0, top: 0, right: 0, bottom: 0 }) {
  const m = {
    left: Math.max(BURN_IN_MARGIN, insets.left) + PIN_DRIFT,
    top: Math.max(BURN_IN_MARGIN, insets.top) + PIN_DRIFT,
    right: Math.max(BURN_IN_MARGIN, insets.right) + PIN_DRIFT,
    bottom: Math.max(BURN_IN_MARGIN, insets.bottom) + PIN_DRIFT,
  }
  const fit = Math.min(1, (screen[0] - m.left - m.right) / box[0], (screen[1] - m.top - m.bottom) / box[1])
  const hop = pinnedDrift(burnInStep(Date.now()))
  return {
    x: m.left + place.x * Math.max(0, screen[0] - box[0] * fit - m.left - m.right) + hop.x,
    y: m.top + place.y * Math.max(0, screen[1] - box[1] * fit - m.top - m.bottom) + hop.y,
    fit,
  }
}

/** Mount the overlay with `patch` over the defaults, tell it the screen and clock sizes, and return it. */
function look(patch: Partial<typeof SCREENSAVER_DEFAULTS> = {}, o: { insets?: { left: number; top: number; right: number; bottom: number }; screen?: [number, number]; box?: [number, number] } = {}) {
  const s = { ...SCREENSAVER_DEFAULTS, enabled: true, ...patch }
  const el = createElement(Screensaver, { visible: true, tz: 'UTC', settings: s, onDismiss: () => {}, onDismissed: () => {} })
  const m = mount(o.insets ? createElement(SafeAreaInsetsContext.Provider, { value: { ...o.insets } }, el) : el)
  const [w, h] = o.screen ?? [1024, 768]
  const [bw, bh] = o.box ?? [300, 150]
  m.act(() => layout(byTestId(m.host, 'screensaver-area')!, w, h))
  m.act(() => layout(byTestId(m.host, 'screensaver-clock-box')!, bw, bh))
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

  it('a pinned clock sits in its place of the grid, hops a few points each burn-in step, and never glides', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'))
    try {
      const timing = vi.spyOn(reactNativeMock.Animated, 'timing')
      const m = look({ clockPosition: 'bottom-right' })
      const first = pinnedAt({ x: 1, y: 1 }, [1024, 768], [300, 150])
      expect(clockTransform(m.host)).toEqual({ x: first.x, y: first.y })
      expect(clockScale(m.host)).toBe(1)
      // Within a step nothing moves.
      m.act(() => vi.advanceTimersByTime(60_000))
      expect(clockTransform(m.host)).toEqual({ x: first.x, y: first.y })
      // A step later it hopped by a few points (at most PIN_DRIFT on each axis, inside the margin).
      for (let i = 0; i < 4; i++) m.act(() => vi.advanceTimersByTime(60_000))
      const next = pinnedAt({ x: 1, y: 1 }, [1024, 768], [300, 150])
      expect(clockTransform(m.host)).toEqual({ x: next.x, y: next.y })
      expect(next.x !== first.x || next.y !== first.y).toBe(true)
      expect(Math.abs(next.x - first.x)).toBeLessThanOrEqual(2 * PIN_DRIFT)
      expect(Math.abs(next.y - first.y)).toBeLessThanOrEqual(2 * PIN_DRIFT)
      // It jumped: no animation was started.
      expect(timing).not.toHaveBeenCalled()
      m.unmount()
      timing.mockRestore()
    } finally {
      vi.useRealTimers()
    }
  })

  it('the automatic clock DOES glide at a burn-in step (so the pinned test above means something)', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'))
    try {
      const timing = vi.spyOn(reactNativeMock.Animated, 'timing')
      const m = look({})
      for (let i = 0; i < 4; i++) m.act(() => vi.advanceTimersByTime(60_000))
      expect(timing).toHaveBeenCalled()
      m.unmount()
      timing.mockRestore()
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    ['top-left', 0, 0],
    ['top-center', 0.5, 0],
    ['middle-center', 0.5, 0.5],
    ['bottom-left', 0, 1],
  ])('pinned %s', (position, x, y) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'))
    try {
      const m = look({ clockPosition: position as 'top-left' })
      const at = pinnedAt({ x, y }, [1024, 768], [300, 150])
      expect(clockTransform(m.host)).toEqual({ x: at.x, y: at.y })
      m.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a pinned clock stays inside the safe area of a phone in landscape and portrait', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'))
    try {
      const land = { left: 62, top: 0, right: 62, bottom: 21 }
      const a = look({ clockPosition: 'top-left' }, { insets: land, screen: [852, 393], box: [300, 150] })
      expect(clockTransform(a.host)).toEqual({ x: pinnedAt({ x: 0, y: 0 }, [852, 393], [300, 150], land).x, y: pinnedAt({ x: 0, y: 0 }, [852, 393], [300, 150], land).y })
      expect(clockTransform(a.host).x).toBeGreaterThanOrEqual(land.left)
      a.unmount()
      const port = { left: 0, top: 59, right: 0, bottom: 34 }
      const b = look({ clockPosition: 'top-center' }, { insets: port, screen: [393, 852], box: [200, 150] })
      expect(clockTransform(b.host).y).toBeGreaterThanOrEqual(port.top)
      b.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a clock bigger than the screen is scaled down to fit inside the margins on both axes (sizes above 100 percent)', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'))
    try {
      // iPhone landscape, box 1400 x 520 at 200 percent: too wide and too tall.
      const insets = { left: 59, top: 0, right: 59, bottom: 21 }
      const screen: [number, number] = [852, 393]
      const box: [number, number] = [1400, 520]
      for (const position of ['top-left', 'middle-center', 'bottom-right'] as const) {
        const m = look({ clockPosition: position, clockScalePercent: 200 }, { insets, screen, box })
        const fit = clockScale(m.host)!
        expect(fit).toBeLessThan(1)
        const { x, y } = clockTransform(m.host)
        expect(x!).toBeGreaterThanOrEqual(insets.left)
        expect(y!).toBeGreaterThanOrEqual(insets.top)
        expect(x! + box[0] * fit).toBeLessThanOrEqual(screen[0] - insets.right + 1e-6)
        expect(y! + box[1] * fit).toBeLessThanOrEqual(screen[1] - insets.bottom + 1e-6)
        m.unmount()
      }
    } finally {
      vi.useRealTimers()
    }
  })

  it('the automatic clock is scaled down too when it does not fit, and not at all when it does', () => {
    const big = look({ clockScalePercent: 200 }, { screen: [393, 852], box: [900, 400] })
    expect(clockScale(big.host)).toBeCloseTo((393 - 2 * BURN_IN_MARGIN) / 900)
    big.unmount()
    const ok = look({}, { screen: [1024, 768], box: [500, 200] })
    expect(clockScale(ok.host)).toBe(1)
    ok.unmount()
  })

  it('the clock text is not shrunk by font fitting (RN caps it at 96 pt): no adjustsFontSizeToFit, sizes come from the setting', () => {
    const m = look({ clockScalePercent: 200 })
    expect(timeStyle(m.host).fontSize).toBe(288)
    m.unmount()
  })

  it('the Animated.View transform holds only the glide translate; the scale is on a plain child (the native driver would overwrite it)', () => {
    const m = look({ clockScalePercent: 150 }, { screen: [393, 852], box: [900, 400] })
    const animated = styleOf(byTestId(m.host, 'screensaver-clock')).transform as Record<string, unknown>[]
    expect(animated.map((t) => Object.keys(t).join())).toEqual(['translateX', 'translateY'])
    const fit = styleOf(byTestId(m.host, 'screensaver-clock-fit'))
    expect(fit.transformOrigin).toBe('top left')
    expect(clockScale(m.host)).toBeLessThan(1)
    expect(byTestId(m.host, 'screensaver-clock')!.contains(byTestId(m.host, 'screensaver-clock-fit'))).toBe(true)
    expect(styleOf(byTestId(m.host, 'screensaver-clock')).transformOrigin).toBeUndefined()
    m.unmount()
  })

  it('over a photo the panel stays on screen and outside the inset when pinned, even at 200 percent', () => {
    state.current = photo
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'))
    try {
      const padH = 48 // 24 pt at 100 percent, doubled
      const padV = 28
      for (const position of ['top-left', 'bottom-right'] as const) {
        const ipad = look({ source: 'photos', clockScalePercent: 200, clockPosition: position }, { box: [300, 150] })
        const { x, y } = clockTransform(ipad.host)
        const fit = clockScale(ipad.host)!
        expect(x! - padH * fit).toBeGreaterThanOrEqual(0)
        expect(y! - padV * fit).toBeGreaterThanOrEqual(0)
        expect(x! + 300 * fit + padH * fit).toBeLessThanOrEqual(1024)
        expect(y! + 150 * fit + padV * fit).toBeLessThanOrEqual(768)
        ipad.unmount()
      }
      const insets = { left: 59, top: 0, right: 59, bottom: 21 }
      const phone = look({ source: 'photos', clockScalePercent: 200, clockPosition: 'top-left' }, { insets, screen: [852, 393], box: [300, 150] })
      const at = clockTransform(phone.host)
      expect(at.x! - padH * clockScale(phone.host)!).toBeGreaterThanOrEqual(insets.left)
      phone.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a very transparent panel over a photo keeps at least a soft shadow, even with the shadow Off', () => {
    state.current = photo
    const m = look({ source: 'photos', clockShadow: 'off', clockBackgroundTransparency: 80 })
    expect(timeStyle(m.host).textShadowRadius).toBe(8)
    m.unmount()
    const clear = look({ source: 'photos', clockShadow: 'off', clockBackgroundTransparency: 60 })
    expect(timeStyle(clear.host).textShadowRadius).toBeUndefined()
    clear.unmount()
  })
})


describe('Screensaver touches: only a tap closes it', () => {
  beforeEach(() => {
    state.current = photo
    state.next = { ...photo, id: 'q', uri: 'file:///photos/q.jpg' }
  })

  it('a tap closes it, and a tap with a little drift still does', () => {
    const { m, onDismiss } = overlay()
    tap(m, 400, 300)
    expect(onDismiss).toHaveBeenCalledTimes(1)
    drag(m, 400, 300, 9, -7)
    expect(onDismiss).toHaveBeenCalledTimes(2)
    expect(state.showNext).not.toHaveBeenCalled()
    expect(state.showPrevious).not.toHaveBeenCalled()
    m.unmount()
  })

  it('a swipe left shows the next slide and does not close it', () => {
    const { m, onDismiss } = overlay()
    drag(m, 600, 300, -200, 6)
    expect(state.showNext).toHaveBeenCalledTimes(1)
    expect(state.showPrevious).not.toHaveBeenCalled()
    expect(onDismiss).not.toHaveBeenCalled()
    m.unmount()
  })

  it('a swipe right shows the previous slide and does not close it', () => {
    const { m, onDismiss } = overlay()
    drag(m, 200, 300, 200, -6)
    expect(state.showPrevious).toHaveBeenCalledTimes(1)
    expect(state.showNext).not.toHaveBeenCalled()
    expect(onDismiss).not.toHaveBeenCalled()
    m.unmount()
  })

  it('a swipe over a video works the same', () => {
    state.current = video
    const { m, onDismiss } = overlay()
    drag(m, 600, 300, -150, 0)
    expect(state.showNext).toHaveBeenCalledTimes(1)
    expect(onDismiss).not.toHaveBeenCalled()
    m.unmount()
  })

  it('vertical drags and in-between moves do nothing at all', () => {
    const { m, onDismiss } = overlay()
    drag(m, 400, 100, 4, 400)
    drag(m, 400, 500, 0, -300)
    drag(m, 400, 300, 90, 90)
    drag(m, 400, 300, 28, 0)
    expect(onDismiss).not.toHaveBeenCalled()
    expect(state.showNext).not.toHaveBeenCalled()
    expect(state.showPrevious).not.toHaveBeenCalled()
    m.unmount()
  })

  it('a second finger makes it neither a tap nor a swipe, and a cancelled touch is forgotten', () => {
    const { m, onDismiss } = overlay()
    const surface = byTestId(m.host, 'screensaver-overlay')!
    m.act(() => touch(surface, 'touchstart', 300, 300, 1))
    m.act(() => touch(surface, 'touchstart', 500, 300, 2))
    m.act(() => touch(surface, 'touchend', 500, 300, 1)) // one finger still down
    m.act(() => touch(surface, 'touchend', 300, 300, 0))
    expect(onDismiss).not.toHaveBeenCalled()
    m.act(() => touch(surface, 'touchstart', 300, 300, 1))
    m.act(() => touch(surface, 'touchcancel', 300, 300, 0))
    m.act(() => touch(surface, 'touchend', 100, 300, 0)) // no start any more: this is not a swipe from the cancelled touch
    expect(state.showNext).not.toHaveBeenCalled()
    m.unmount()
  })

  it('tells the slideshow when a finger goes down, and when the last one is up or the touch is cancelled', () => {
    state.touchStart.mockClear()
    state.touchEnd.mockClear()
    const { m } = overlay()
    const surface = byTestId(m.host, 'screensaver-overlay')!
    m.act(() => touch(surface, 'touchstart', 300, 300, 1))
    expect(state.touchStart).toHaveBeenCalledTimes(1)
    m.act(() => touch(surface, 'touchstart', 500, 300, 2))
    m.act(() => touch(surface, 'touchend', 500, 300, 1)) // one finger still down
    expect(state.touchEnd).not.toHaveBeenCalled()
    m.act(() => touch(surface, 'touchend', 300, 300, 0))
    expect(state.touchEnd).toHaveBeenCalledTimes(1)
    m.act(() => touch(surface, 'touchstart', 300, 300, 1))
    m.act(() => touch(surface, 'touchcancel', 300, 300, 0))
    expect(state.touchEnd).toHaveBeenCalledTimes(2)
    m.unmount()
  })

  it('a swipe with nothing else to show (clock source, or a single photo) does not close it either', () => {
    state.next = null
    const { m, onDismiss } = overlay()
    drag(m, 600, 300, -200, 0)
    expect(state.showNext).not.toHaveBeenCalled() // the slideshow has nothing to move to
    expect(onDismiss).not.toHaveBeenCalled()
    m.unmount()
    const clock = mount(createElement(Screensaver, { visible: true, tz: 'UTC', settings: { ...SCREENSAVER_DEFAULTS, enabled: true }, onDismiss, onDismissed: () => {} }))
    drag(clock, 600, 300, -200, 0)
    expect(onDismiss).not.toHaveBeenCalled()
    tap(clock, 300, 300)
    expect(onDismiss).toHaveBeenCalledTimes(1)
    clock.unmount()
  })

  it('VoiceOver: Next photo, Previous photo and Close screensaver on the screensaver, and a double tap closes it', () => {
    const { m, onDismiss } = overlay()
    const surface = byTestId(m.host, 'screensaver-overlay')!
    const labels = (JSON.parse(surface.getAttribute('data-actions')!) as { label: string }[]).map((a) => a.label)
    expect(labels).toEqual(['Next photo', 'Previous photo', 'Close screensaver'])
    expect(surface.getAttribute('data-accessible')).toBe('true')
    m.act(() => accessibilityAction(surface, 'Next photo'))
    expect(state.showNext).toHaveBeenCalledTimes(1)
    m.act(() => accessibilityAction(surface, 'Previous photo'))
    expect(state.showPrevious).toHaveBeenCalledTimes(1)
    expect(onDismiss).not.toHaveBeenCalled()
    m.act(() => accessibilityAction(surface, 'Close screensaver'))
    expect(onDismiss).toHaveBeenCalledTimes(1)
    m.act(() => accessibilityTap(surface))
    expect(onDismiss).toHaveBeenCalledTimes(2)
    // VoiceOver's two-finger Z (escape) closes it too.
    m.act(() => accessibilityEscape(surface))
    expect(onDismiss).toHaveBeenCalledTimes(3)
    // The action names are the words VoiceOver reads.
    expect((JSON.parse(surface.getAttribute('data-actions')!) as { name: string }[]).map((a) => a.name)).toEqual(['Next photo', 'Previous photo', 'Close screensaver'])
    m.unmount()
  })

  it('a drag that wandered away and came back near its start is not a tap, and does not close it', () => {
    const { m, onDismiss } = overlay()
    const surface = byTestId(m.host, 'screensaver-overlay')!
    m.act(() => touch(surface, 'touchstart', 400, 300))
    m.act(() => touch(surface, 'touchmove', 400, 420))
    m.act(() => touch(surface, 'touchmove', 402, 304))
    m.act(() => touch(surface, 'touchend', 402, 304))
    expect(onDismiss).not.toHaveBeenCalled()
    // A finger that only jiggles inside the tap area is still a tap.
    m.act(() => touch(surface, 'touchstart', 400, 300))
    m.act(() => touch(surface, 'touchmove', 408, 306))
    m.act(() => touch(surface, 'touchend', 403, 301))
    expect(onDismiss).toHaveBeenCalledTimes(1)
    m.unmount()
  })

  it('after a VoiceOver Next the new slide is announced ("Video" for a video); a swipe or an automatic change is not', () => {
    const announce = vi.spyOn(reactNativeMock.AccessibilityInfo, 'announceForAccessibility')
    const { m } = overlay()
    announce.mockClear() // the overlay's own opening announcement
    // A new settings object draws the photos again, as the slideshow's own store does in the app; this one is a fake.
    const element = () => createElement(Screensaver, { visible: true, tz: 'UTC', settings: { ...settings }, onDismiss: () => {}, onDismissed: () => {} })
    const surface = byTestId(m.host, 'screensaver-overlay')!
    // An automatic change: nothing.
    state.current = { ...photo, id: 'auto' }
    m.rerender(element())
    expect(announce).not.toHaveBeenCalled()
    // A swipe: nothing (a sighted gesture).
    drag(m, 600, 300, -200, 0)
    state.current = { ...photo, id: 'swiped' }
    m.rerender(element())
    expect(announce).not.toHaveBeenCalled()
    // A VoiceOver action: the slide that arrives is announced once.
    m.act(() => accessibilityAction(surface, 'Next photo'))
    state.current = { ...video, id: 'clip' }
    m.rerender(element())
    expect(announce).toHaveBeenCalledTimes(1)
    expect(announce).toHaveBeenLastCalledWith('Video')
    state.current = { ...photo, id: 'later' }
    m.rerender(element())
    expect(announce).toHaveBeenCalledTimes(1)
    announce.mockRestore()
    m.unmount()
  })

  it('VoiceOver is offered only Close when there is nothing to browse', () => {
    state.next = null
    const { m } = overlay()
    const surface = byTestId(m.host, 'screensaver-overlay')!
    expect((JSON.parse(surface.getAttribute('data-actions')!) as { label: string }[]).map((a) => a.label)).toEqual(['Close screensaver'])
    m.unmount()
  })
})

describe('Screensaver photo motion and transition', () => {
  beforeEach(() => {
    state.current = photo
    state.next = null
  })
  const withSettings = (patch: Partial<typeof SCREENSAVER_DEFAULTS>) =>
    mount(createElement(Screensaver, { visible: true, tz: 'UTC', settings: { ...settings, ...patch }, onDismiss: () => {}, onDismissed: () => {} }))

  it('the defaults are today\'s slideshow: no motion, a 1.2 second fade, the interval as set', () => {
    const m = withSettings({})
    expect(state.layerProps).toMatchObject({ motion: 'none', fadeMs: 1200 })
    expect(state.slideshowArgs?.[2]).toBe(20_000)
    m.unmount()
  })

  it('passes the chosen motion and transition, and the motion runs over the interval plus the fade', () => {
    const m = withSettings({ photoMotion: 'ken-burns', intervalSeconds: 30 })
    expect(state.layerProps).toMatchObject({ motion: 'ken-burns', fadeMs: 1200, motionMs: 31_200 })
    m.unmount()
    const cut = withSettings({ photoMotion: 'slow-zoom', photoTransition: 'cut', intervalSeconds: 10 })
    expect(state.layerProps).toMatchObject({ motion: 'slow-zoom', fadeMs: 0, motionMs: 10_000 })
    cut.unmount()
  })

  it('Reduce Motion: no motion and a cut, whatever was chosen', () => {
    state.reduceMotion = true
    for (const photoTransition of ['crossfade', 'cut'] as const) {
      const m = withSettings({ photoMotion: 'ken-burns', photoTransition })
      expect(state.layerProps).toMatchObject({ motion: 'none', fadeMs: 0 })
      m.unmount()
    }
  })

  it('the clock\'s transform is the same with every motion (the motion is on the photo layers only)', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'))
    try {
      const seen: unknown[] = []
      for (const photoMotion of ['none', 'slow-zoom', 'ken-burns'] as const) {
        const m = look({ source: 'photos', photoMotion })
        seen.push([clockTransform(m.host), clockScale(m.host), styleOf(byTestId(m.host, 'screensaver-clock')).transform])
        expect(state.layerProps?.motion).toBe(photoMotion)
        m.unmount()
      }
      expect(seen[1]).toEqual(seen[0])
      expect(seen[2]).toEqual(seen[0])
    } finally {
      vi.useRealTimers()
    }
  })
})


describe('Screensaver motion before Reduce Motion is known', () => {
  beforeEach(() => {
    state.current = photo
    state.next = null
  })
  const withSettings = (patch: Partial<typeof SCREENSAVER_DEFAULTS>) =>
    mount(createElement(Screensaver, { visible: true, tz: 'UTC', settings: { ...settings, ...patch }, onDismiss: () => {}, onDismissed: () => {} }))

  it('starts no motion until the first Reduce Motion read has finished, then follows the chosen one', () => {
    state.motionReady = false
    const m = withSettings({ photoMotion: 'ken-burns' })
    expect(state.layerProps?.motion).toBe('none')
    state.motionReady = true
    m.rerender(createElement(Screensaver, { visible: true, tz: 'UTC', settings: { ...settings, photoMotion: 'ken-burns' }, onDismiss: () => {}, onDismissed: () => {} }))
    expect(state.layerProps?.motion).toBe('ken-burns')
    m.unmount()
  })

  it('Reduce Motion read as on stays none', () => {
    state.reduceMotion = true
    const m = withSettings({ photoMotion: 'slow-zoom' })
    expect(state.layerProps?.motion).toBe('none')
    m.unmount()
  })
})

describe('Screensaver mute toggle and caption', () => {
  beforeEach(() => {
    state.current = video
    state.next = null
  })
  const base = { ...SCREENSAVER_DEFAULTS, enabled: true, source: 'photos' as const, showCaption: true }
  const render = (patch: Partial<typeof SCREENSAVER_DEFAULTS>, insets = { left: 0, top: 0, right: 0, bottom: 0 }) =>
    mount(
      createElement(
        SafeAreaInsetsContext.Provider,
        { value: insets },
        createElement(Screensaver, { visible: true, tz: 'UTC', settings: { ...base, ...patch }, onDismiss: () => {}, onDismissed: () => {} })
      )
    )

  it('a wide clock pinned bottom-centre moves the toggle to the bottom left, like bottom-right', () => {
    for (const [pos, scale, side] of [
      ['bottom-center', 100, 'right'],
      ['bottom-center', 150, 'left'],
      ['bottom-right', 100, 'left'],
    ] as const) {
      const m = render({ clockPosition: pos, clockScalePercent: scale })
      const st = styleOf(toggle(m.host))
      expect(st[side]).toBe(32)
      expect(st[side === 'left' ? 'right' : 'left']).toBeUndefined()
      m.unmount()
    }
  })

  it('the caption is padded away from the toggle on its side, and not otherwise', () => {
    state.current = { ...video, caption: 'A long caption that can run to two lines on a phone' }
    const right = render({})
    expect(styleOf(byTestId(right.host, 'screensaver-caption'))).toMatchObject({ paddingRight: 32 + 52 + 16 })
    expect(styleOf(byTestId(right.host, 'screensaver-caption')).paddingLeft).toBeUndefined()
    right.unmount()
    const left = render({ clockPosition: 'bottom-right' }, { left: 30, top: 0, right: 0, bottom: 0 })
    expect(styleOf(byTestId(left.host, 'screensaver-caption'))).toMatchObject({ paddingLeft: 46 + 52 + 16 })
    left.unmount()
    // A photo has no toggle: the caption keeps its own padding.
    state.current = { ...photo, caption: 'A photo caption' }
    const still = render({})
    expect(styleOf(byTestId(still.host, 'screensaver-caption')).paddingRight).toBeUndefined()
    still.unmount()
  })
})
