// @vitest-environment jsdom
/**
 * Photo motion in the slideshow layers: one native-driven animation per photo,
 * on the photo layer's own transform only (never the fade's view, the image or
 * anything of the clock), nothing when the motion is None, a cut or a crossfade
 * under it, and the poses it moves between come from lib/screensaver/photo-motion.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { KEN_BURNS_SCALE, motionPath } from '../../lib/screensaver/photo-motion'
import type { Slide } from '../../lib/screensaver/slideshow'
import { byTestId, mount } from '../testing/mount'
import { images, resetImages } from '../testing/expo-image-mock'
import { layout, reactNativeMock } from '../testing/rn-dom-mock'

vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
vi.mock('expo-video', async () => await import('../testing/expo-video-mock'))
vi.mock('expo-image', async () => await import('../testing/expo-image-mock'))
vi.mock('../../theme', () => ({
  MIN_TAP_TARGET: 44,
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }) }),
}))

const { SlideshowLayers } = await import('./SlideshowLayers')

const photo = (id: string): Slide => ({ id, uri: `file:///photos/${id}.jpg`, caption: null, kind: 'photo', durationSeconds: null })
const video = (id: string): Slide => ({ id, uri: `file:///photos/${id}.mov`, caption: null, kind: 'video', durationSeconds: 8 })

const FADE = 1200
const MOTION_MS = 21_200
type Props = Parameters<typeof SlideshowLayers>[0]
const layers = (current: Slide, next: Slide | null, over: Partial<Props> = {}) =>
  createElement(SlideshowLayers, {
    current,
    next,
    fadeMs: FADE,
    onFailed: vi.fn(),
    muted: true,
    playVideos: true,
    onVideoEnded: vi.fn(),
    motionMs: MOTION_MS,
    ...over,
  })
const load = (s: Slide) => act(() => images.get(s.id)?.onLoad?.({ source: { url: s.uri } }))

type Config = { toValue: number; duration: number; useNativeDriver: boolean; easing?: unknown }
let timing: { mock: { calls: unknown[][] }; mockRestore: () => void }
const configs = () => timing.mock.calls.map((c) => c[1] as Config)
const motionRuns = () => configs().filter((c) => c.duration === MOTION_MS)
const fadeRuns = () => configs().filter((c) => c.duration === FADE)

const styleOf = (el: HTMLElement | null) => JSON.parse(el?.getAttribute('data-style') ?? '{}') as Record<string, unknown>
type Transform = { translateX: { interpolation: { outputRange: number[] } }; translateY: { interpolation: { outputRange: number[] } }; scale: { interpolation: { outputRange: number[] } } }[]
const transformOf = (host: HTMLElement, slot: 0 | 1): Transform | undefined => styleOf(byTestId(host, `slideshow-motion-${slot}`)).transform as Transform | undefined

function start(over: Partial<Props>) {
  const m = mount(layers(photo('a'), photo('b'), over))
  act(() => layout(byTestId(m.host, 'slideshow-layers')!, 1024, 768))
  load(photo('a'))
  return m
}

beforeEach(() => {
  resetImages()
  timing = vi.spyOn(reactNativeMock.Animated, 'timing')
})
afterEach(() => {
  timing.mockRestore()
  document.body.innerHTML = ''
})

describe('SlideshowLayers motion', () => {
  it('None: no motion animation, no transform on any layer (today\'s slideshow)', () => {
    const m = start({ motion: 'none' })
    expect(motionRuns()).toHaveLength(0)
    expect(fadeRuns()).toHaveLength(1)
    for (const slot of [0, 1] as const) expect(transformOf(m.host, slot)).toBeUndefined()
    m.unmount()
  })

  it('leaving the motion out is None', () => {
    const m = start({})
    expect(motionRuns()).toHaveLength(0)
    m.unmount()
  })

  it('Ken Burns: ONE animation for the photo, native driver, linear, over the whole motion time', () => {
    const m = start({ motion: 'ken-burns' })
    const runs = motionRuns()
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ toValue: 1, duration: MOTION_MS, useNativeDriver: true })
    expect(typeof runs[0].easing).toBe('function')
    // The crossfade into the photo is its own native animation on the opacity.
    expect(fadeRuns()).toHaveLength(1)
    expect(fadeRuns()[0].useNativeDriver).toBe(true)
    // Every animation of the slideshow uses the native driver.
    for (const c of configs()) expect(c.useNativeDriver).toBe(true)
    m.unmount()
  })

  it('the transform is on the photo layer\'s motion view only: scale and both offsets, all interpolations of one value', () => {
    const m = start({ motion: 'ken-burns' })
    // The first photo went into the back layer (slot 1).
    const t = transformOf(m.host, 1)!
    expect(t.map((e) => Object.keys(e)[0])).toEqual(['translateX', 'translateY', 'scale'])
    const path = motionPath('ken-burns', 'a', { width: 1024, height: 768 })!
    expect(t[2].scale.interpolation.outputRange).toEqual([path.from.scale, path.to.scale])
    expect(t[0].translateX.interpolation.outputRange).toEqual([path.from.x, path.to.x])
    expect(t[1].translateY.interpolation.outputRange).toEqual([path.from.y, path.to.y])
    expect([path.from.scale, path.to.scale].sort()).toEqual([1, KEN_BURNS_SCALE])
    // The fade's view (the parent) has opacity and no transform: the two never share a view.
    const motionView = byTestId(m.host, 'slideshow-motion-1')!
    const fadeView = motionView.parentElement!
    expect(styleOf(fadeView).transform).toBeUndefined()
    expect(styleOf(fadeView).opacity).toBeDefined()
    expect(styleOf(motionView).opacity).toBeUndefined()
    // The container holding both layers has no transform, and the image is not given one.
    expect(styleOf(byTestId(m.host, 'slideshow-layers')).transform).toBeUndefined()
    // No plain number is mixed into the animated transform (Fabric would ignore React's part of it).
    for (const e of t) expect(Object.values(e)[0]).toHaveProperty('interpolation')
    m.unmount()
  })

  it('Slow zoom: one animation from 1.0 to 1.08, no pan', () => {
    const m = start({ motion: 'slow-zoom' })
    expect(motionRuns()).toHaveLength(1)
    const t = transformOf(m.host, 1)!
    expect(t[2].scale.interpolation.outputRange).toEqual([1, 1.08])
    expect(t[0].translateX.interpolation.outputRange).toEqual([0, 0])
    expect(t[1].translateY.interpolation.outputRange).toEqual([0, 0])
    m.unmount()
  })

  it('the next photo gets its own run when it fades in, not before: one animation per photo', () => {
    const m = start({ motion: 'ken-burns' })
    expect(motionRuns()).toHaveLength(1)
    // The old photo's layer is reused for the new "next"; nothing starts for a photo that is not on screen.
    m.rerender(layers(photo('b'), photo('c'), { motion: 'ken-burns' }))
    expect(motionRuns()).toHaveLength(1)
    load(photo('b'))
    expect(motionRuns()).toHaveLength(2)
    // Each photo's direction follows its own id.
    const front = transformOf(m.host, 0)!
    const pathB = motionPath('ken-burns', 'b', { width: 1024, height: 768 })!
    expect(front[2].scale.interpolation.outputRange).toEqual([pathB.from.scale, pathB.to.scale])
    m.unmount()
  })

  it('a Cut (no fade) still moves the photo, over the same time', () => {
    const m = start({ motion: 'slow-zoom', fadeMs: 0, motionMs: MOTION_MS })
    expect(fadeRuns()).toHaveLength(0)
    expect(motionRuns()).toHaveLength(1)
    m.unmount()
  })

  it('a video never gets a motion run, and no layer is made for it', () => {
    const m = mount(layers(video('v'), photo('b'), { motion: 'ken-burns' }))
    act(() => layout(byTestId(m.host, 'slideshow-layers')!, 1024, 768))
    expect(motionRuns()).toHaveLength(0)
    expect(images.has('v')).toBe(false)
    m.unmount()
  })

  it('turning the motion off (Reduce Motion) keeps the Animated transform and rests it at the identity, so Fabric writes it', () => {
    const m = start({ motion: 'ken-burns' })
    expect(transformOf(m.host, 1)).toBeDefined()
    m.rerender(layers(photo('a'), photo('b'), { motion: 'none' }))
    // Never taken off a layer that has moved: rest to rest (the native value is reset to 0, which is the identity).
    const t = transformOf(m.host, 1)!
    expect(t[2].scale.interpolation.outputRange).toEqual([1, 1])
    expect(t[0].translateX.interpolation.outputRange).toEqual([0, 0])
    expect(t[1].translateY.interpolation.outputRange).toEqual([0, 0])
    expect(motionRuns()).toHaveLength(1)
    m.unmount()
  })

  it('a photo shown when the motion is turned on stays put (rest to rest) until the next photo', () => {
    const m = start({ motion: 'none' })
    load(photo('a'))
    m.rerender(layers(photo('a'), photo('b'), { motion: 'ken-burns' }))
    // After the first fade, photo a is in front in slot 1 and the next photo b waits in slot 0.
    const rest = (slot: 0 | 1) => transformOf(m.host, slot)![2].scale.interpolation.outputRange
    expect(rest(1)).toEqual([1, 1]) // a: no run was started for it, so it holds still
    expect(rest(0)).not.toEqual([1, 1]) // b: will move when it comes in
    expect(motionRuns()).toHaveLength(0)
    // The next photo, when it fades in, runs its own motion.
    m.rerender(layers(photo('b'), photo('c'), { motion: 'ken-burns' }))
    load(photo('b'))
    expect(motionRuns()).toHaveLength(1)
    // The held photo comes back later (a short playlist): it gets its motion this time, and is not snapped to rest again.
    m.rerender(layers(photo('a'), photo('b'), { motion: 'ken-burns' }))
    load(photo('a'))
    expect(motionRuns()).toHaveLength(2)
    const again = transformOf(m.host, 1)!
    const path = motionPath('ken-burns', 'a', { width: 1024, height: 768 })!
    expect(again[2].scale.interpolation.outputRange).toEqual([path.from.scale, path.to.scale])
    expect(again[0].translateX.interpolation.outputRange).toEqual([path.from.x, path.to.x])
    expect(again[1].translateY.interpolation.outputRange).toEqual([path.from.y, path.to.y])
    m.unmount()
  })

  it('the default None from mount creates no Animated transform on any layer, even after photos change', () => {
    const m = start({ motion: 'none' })
    m.rerender(layers(photo('b'), photo('c'), { motion: 'none' }))
    load(photo('b'))
    for (const slot of [0, 1] as const) expect(transformOf(m.host, slot)).toBeUndefined()
    m.unmount()
  })

  it('a new screen size (rotation) starts no animation: the photo keeps its place in its motion', () => {
    const m = start({ motion: 'ken-burns' })
    const calls = timing.mock.calls.length
    act(() => layout(byTestId(m.host, 'slideshow-layers')!, 768, 1024))
    const path = motionPath('ken-burns', 'a', { width: 768, height: 1024 })!
    expect(transformOf(m.host, 1)![0].translateX.interpolation.outputRange).toEqual([path.from.x, path.to.x])
    expect(timing.mock.calls.length).toBe(calls)
    m.unmount()
  })

  it('re-rendering (a clock tick) keeps the same transform nodes and starts nothing', () => {
    const m = start({ motion: 'ken-burns' })
    const before = JSON.stringify(transformOf(m.host, 1))
    const calls = timing.mock.calls.length
    for (let i = 0; i < 5; i++) m.rerender(layers(photo('a'), photo('b'), { motion: 'ken-burns' }))
    expect(JSON.stringify(transformOf(m.host, 1))).toBe(before)
    expect(timing.mock.calls.length).toBe(calls)
    m.unmount()
  })
})
