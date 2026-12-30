// @vitest-environment jsdom
/**
 * The Today band in the real screensaver (#523): where the clock, the caption and the mute button are with it and
 * without it, and that nothing it does reaches the photos. What it says is in lib/screensaver/today-band.test.ts, where
 * it stands in every combination too, and its data in integration/journeys/today-screensaver.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { burnInStep, BURN_IN_STEP_MS } from '../../lib/screensaver/burnin'
import { pinnedDrift } from '../../lib/screensaver/clock-look'
import { CLOCK_POSITIONS, SCREENSAVER_DEFAULTS, type ScreensaverSettings, type TodayBand as Mode } from '../../lib/screensaver/settings'
import type { Slide } from '../../lib/screensaver/slideshow'
import type { BandPart } from '../../lib/screensaver/today-band'
import { byTestId, mount } from '../testing/mount'
import { layout } from '../testing/rn-dom-mock'
import { touch } from '../testing/rn-touch'

const VIDEO: Slide = { id: 'v', uri: 'file:///photos/v.mov', caption: 'At the lake', kind: 'video', durationSeconds: 9 }
const h = vi.hoisted(() => ({ parts: undefined as unknown, tell: null as null | (() => void), broken: false, modes: [] as string[], layers: 0, playlists: 0 }))

vi.mock('react-native', async () => ({ ...(await import('../testing/rn-dom-mock')).reactNativeMock, useWindowDimensions: () => ({ width: 1024, height: 768, fontScale: 1 }) }))
vi.mock('react-native-safe-area-context', async () => ({ SafeAreaInsetsContext: (await import('react')).createContext(null) }))
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('expo-status-bar', () => ({ setStatusBarHidden: () => {} }))
vi.mock('../../theme', () => ({ MIN_TAP_TARGET: 44, useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }) }) }))
vi.mock('../../lib/is-pad', () => ({ isPadDevice: () => true }))
vi.mock('../../hooks/useReduceMotion', () => ({ useReduceMotionState: () => ({ reduceMotion: false, ready: true }) }))
vi.mock('../../hooks/useScreensaverPlaylist', () => ({ useScreensaverPlaylist: () => ((h.playlists += 1), { entries: [], arrange: (l: unknown) => l, loading: false }) }))
const nothing = () => {}
vi.mock('../../hooks/useSlideshow', () => ({
  useSlideshow: () => ({ current: VIDEO, next: null, reportFailed: nothing, reportVideoEnded: nothing, showNext: nothing, showPrevious: nothing, touchStart: nothing, touchEnd: nothing }),
}))
vi.mock('./SlideshowLayers', () => ({ SlideshowLayers: () => ((h.layers += 1), null) }))
vi.mock('./ScreensaverCountdown', () => ({ ScreensaverCountdown: () => null }))
vi.mock('../../hooks/useTodayBand', async () => {
  const { useReducer } = await import('react')
  return {
    useTodayBand: (mode: string) => {
      h.modes.push(mode)
      if (h.broken) throw new TypeError('a row that is no meal')
      h.tell = useReducer((n: number) => n + 1, 0)[1]
      return h.parts
    },
  }
})

const { Screensaver } = await import('./Screensaver')

const EVENT: BandPart = { label: 'Next, 4:00 PM', title: 'Soccer practice', spoken: 'Next: Soccer practice, 4:00 PM' }
const DINNER: BandPart = { label: 'Dinner', title: 'Vegetable lasagna', spoken: 'Dinner: Vegetable lasagna' }
const settings: ScreensaverSettings = { ...SCREENSAVER_DEFAULTS, enabled: true, source: 'photos', showCaption: true }
/** The start of a burn-in step whose hop is none. */
const START = 8 * BURN_IN_STEP_MS * 100_000

const style = (el: HTMLElement | null) => JSON.parse(el!.getAttribute('data-style')!) as Record<string, number> & { transform?: Record<string, number>[] }

function show(today: Mode | undefined, over: Partial<ScreensaverSettings> = {}, size = { width: 1024, height: 768 }) {
  const onDismiss = vi.fn()
  const m = mount(createElement(Screensaver, { visible: true, tz: 'UTC', settings: { ...settings, ...over }, today, onDismiss, onDismissed: () => {} }))
  const at = (id: string) => byTestId(m.host, id)
  m.act(() => {
    layout(at('screensaver-area')!, size.width, size.height)
    layout(at('screensaver-clock-box')!, 300, 180)
  })
  return {
    ...m,
    at,
    onDismiss,
    band: () => at('screensaver-today'),
    label: () => at('screensaver-overlay')!.getAttribute('aria-label')!,
    /** Lower edges of the caption and the mute button, and how the clock is scaled. */
    places: () => ({ caption: style(at('screensaver-caption')).bottom, mute: style(at('screensaver-mute-toggle')).bottom, fit: style(at('screensaver-clock-fit')).transform![0]!.scale }),
    says: (parts: BandPart[] | undefined) => m.act(() => ((h.parts = parts), h.tell!())),
  }
}

beforeEach(() => {
  vi.useFakeTimers({ now: START })
  Object.assign(h, { parts: [EVENT, DINNER], tell: null, broken: false, modes: [], layers: 0, playlists: 0 })
})
afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('off', () => {
  it('is the screensaver as it was: nothing of the band is mounted or read, and everything stands where it stood', () => {
    for (const today of ['off', undefined] as const) {
      const s = show(today)
      expect(s.band()).toBeNull()
      expect(h.modes).toEqual([])
      expect(s.places()).toEqual({ caption: 32, mute: 32, fit: 1 })
      expect(s.label()).toMatch(/^Screensaver\. [^.]+$/)
      s.unmount()
    }
  })
})

describe('on', () => {
  it('shows both parts, label over title, each on one line, on the panel of the clock', () => {
    const s = show('titles')
    expect(h.modes[0]).toBe('titles')
    const texts = Array.from(s.band()!.querySelectorAll('[data-lines]'))
    expect(texts.map((t) => t.textContent)).toEqual(['Next, 4:00 PM', 'Soccer practice', 'Dinner', 'Vegetable lasagna'])
    expect(texts.every((t) => t.getAttribute('data-lines') === '1')).toBe(true)
    expect(texts.map((t) => style(t as HTMLElement))).toMatchObject([
      { fontSize: 22, opacity: 0.85, color: 'white' },
      { fontSize: 30, color: 'white' },
      { fontSize: 22 },
      { fontSize: 30 },
    ])
    const panel = s.band()!.firstElementChild as HTMLElement
    // The screen less 40, and less 100 where the mute button can stand.
    expect(style(panel)).toMatchObject({ maxWidth: 884, flexDirection: 'row', paddingVertical: 14 })
    expect(style(panel.firstElementChild as HTMLElement)).toMatchObject({ backgroundColor: 'black', opacity: 0.6, borderRadius: 28 })
    s.unmount()
  })

  it('takes no touches and is not read by itself; a tap where it stands closes the screensaver', () => {
    const s = show('titles')
    expect(s.band()!.getAttribute('data-pointer-events')).toBe('none')
    expect(s.band()!.getAttribute('data-important')).toBe('no-hide-descendants')
    expect(s.band()!.querySelector('[role=button]')).toBeNull()
    const surface = s.at('screensaver-overlay')!
    s.act(() => touch(surface, 'touchstart', 512, 700))
    s.act(() => touch(surface, 'touchend', 512, 700))
    expect(s.onDismiss).toHaveBeenCalledTimes(1)
    s.unmount()
  })

  it('its words end the one label that VoiceOver reads', () => {
    const s = show('titles')
    expect(s.label()).toMatch(/^Screensaver\. [^.]+\. Next: Soccer practice, 4:00 PM\. Dinner: Vegetable lasagna$/)
    s.unmount()
  })

  it('the caption moves up by the band, the mute button stays beside it, and the clock stays clear of both in every place', () => {
    for (const clockPosition of CLOCK_POSITIONS) {
      for (const size of [{ width: 1024, height: 768 }, { width: 768, height: 1024 }]) {
        const s = show('titles', { clockPosition, clockScalePercent: 200 }, size)
        s.act(() => layout(s.at('screensaver-clock-box')!, 900, 460))
        const { caption, mute, fit } = s.places()
        // 40 to the edge, 92 high, 16 above it. The button is where it is without a band, and ends 84 above the edge.
        expect([caption, mute]).toEqual([32 + 148, 32])
        const corner = clockPosition === 'bottom-right' || clockPosition === 'bottom-center' ? 'left' : 'right'
        expect(style(s.at('screensaver-mute-toggle'))[corner]).toBe(32)
        expect(style(s.band())[corner]).toBeGreaterThanOrEqual(32 + 52 + 8 + 8)
        // 96 for the caption, and the clock's margins and panel.
        expect(460 * fit).toBeLessThanOrEqual(size.height - 148 - 96 - 80)
        expect(style(s.band()).bottom).toBe(40)
        s.unmount()
      }
    }
  })

  it('there is room for it before it is read, and without anything to say it is not there and takes no room', () => {
    h.parts = undefined
    const s = show('titles')
    expect(s.band()).toBeNull()
    expect(s.places().caption).toBe(180)
    s.says([DINNER])
    expect(s.places().caption).toBe(180)
    expect(s.band()!.textContent).toBe('DinnerVegetable lasagna')
    s.says([])
    expect(s.band()).toBeNull()
    expect(s.places()).toEqual({ caption: 32, mute: 32, fit: 1 })
    expect(s.label()).toMatch(/^Screensaver\. [^.]+$/)
    s.unmount()
  })

  it('what goes wrong in it takes only the band away: photos, clock and caption stay, where they are without it', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const s = show('titles')
    h.broken = true
    s.act(() => h.tell!())
    expect(s.band()).toBeNull()
    expect(s.places()).toEqual({ caption: 32, mute: 32, fit: 1 })
    expect(s.label()).toMatch(/^Screensaver\. [^.]+$/)
    expect(h.layers).toBeGreaterThan(0)
    s.unmount()
    // Also from the first moment on, and the next time it is tried again.
    const again = show('titles')
    expect(again.at('screensaver-clock')).not.toBeNull()
    expect(again.places().caption).toBe(32)
    again.unmount()
    h.broken = false
    const later = show('titles')
    expect(later.band()).not.toBeNull()
    later.unmount()
    quiet.mockRestore()
  })

  it('hops with each burn-in step, and never moves in between', () => {
    const s = show('titles')
    for (let step = 1; step <= 3; step++) {
      const before = s.band()!.getAttribute('data-style')
      s.act(() => void vi.advanceTimersByTime(BURN_IN_STEP_MS - 60_000))
      expect(s.band()!.getAttribute('data-style')).toBe(before)
      s.act(() => void vi.advanceTimersByTime(60_000))
      const hop = pinnedDrift(burnInStep(START) + step)
      expect(style(s.band()).transform).toEqual([{ translateX: hop.x }, { translateY: hop.y }])
      expect(style(s.band()).bottom).toBe(40)
    }
    s.unmount()
  })

  it('the photo and video layers are not drawn again for the band, the minute or the clock', () => {
    h.parts = undefined
    const s = show('titles')
    Object.assign(h, { layers: 0, playlists: 0 })
    s.says([EVENT, DINNER])
    s.says([{ ...EVENT, title: 'Swim class', spoken: 'Next: Swim class, 6:00 PM' }])
    s.says([])
    s.says([DINNER])
    s.act(() => void vi.advanceTimersByTime(3 * BURN_IN_STEP_MS))
    expect(s.label()).toContain('Dinner: Vegetable lasagna')
    expect([h.layers, h.playlists]).toEqual([0, 0])
    s.unmount()
  })
})
