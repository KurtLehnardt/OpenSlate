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
import { layout, reactNativeMock } from '../testing/rn-dom-mock'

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
