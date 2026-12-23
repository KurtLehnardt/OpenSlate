import { describe, expect, it } from 'vitest'
import { CROSSFADE_MS } from './motion'
import {
  KEN_BURNS_PAN_USE,
  KEN_BURNS_SCALE,
  PAN_DIRECTIONS,
  SLOW_ZOOM_SCALE,
  containedSize,
  covers,
  effectivePhotoMotion,
  hashId,
  kenBurnsChoice,
  maxOffset,
  motionDurationMs,
  motionPath,
  transitionMs,
} from './photo-motion'

const SCREENS = [
  { width: 1024, height: 768 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 2388, height: 1668 },
]
const ids = Array.from({ length: 200 }, (_, i) => `photo-${i}-${(i * 7919).toString(16)}`)

describe('which motion plays', () => {
  it('Reduce Motion turns every motion off, and nothing else does', () => {
    for (const m of ['none', 'slow-zoom', 'ken-burns'] as const) {
      expect(effectivePhotoMotion(m, true)).toBe('none')
      expect(effectivePhotoMotion(m, false)).toBe(m)
    }
  })

  it('a crossfade is the length it always was, a cut is instant, and Reduce Motion makes both a cut', () => {
    expect(transitionMs('crossfade', false)).toBe(CROSSFADE_MS)
    expect(CROSSFADE_MS).toBe(1200)
    expect(transitionMs('cut', false)).toBe(0)
    expect(transitionMs('crossfade', true)).toBe(0)
    expect(transitionMs('cut', true)).toBe(0)
  })

  it('motion runs over the interval plus the fade into the photo', () => {
    expect(motionDurationMs(20_000, 1200)).toBe(21_200)
    expect(motionDurationMs(20_000, 0)).toBe(20_000)
    expect(motionDurationMs(0, 0)).toBe(1)
  })
})

describe('none and slow zoom', () => {
  it('none has no path', () => {
    expect(motionPath('none', 'a', SCREENS[0])).toBeNull()
  })

  it('slow zoom is 1.0 to 1.08 about the centre, with no pan', () => {
    for (const id of ids.slice(0, 10)) {
      expect(motionPath('slow-zoom', id, SCREENS[0])).toEqual({ from: { scale: 1, x: 0, y: 0 }, to: { scale: 1.08, x: 0, y: 0 } })
    }
    expect(SLOW_ZOOM_SCALE).toBe(1.08)
  })
})

describe('Ken Burns direction', () => {
  it('is the same every time for the same photo, whatever the screen', () => {
    for (const id of ids) {
      const a = motionPath('ken-burns', id, SCREENS[0])!
      const b = motionPath('ken-burns', id, SCREENS[0])!
      expect(b).toEqual(a)
      // The choice itself depends on the id alone.
      expect(kenBurnsChoice(id)).toEqual(kenBurnsChoice(id))
    }
    expect(hashId('abc')).toBe(hashId('abc'))
  })

  it('varies from photo to photo: every direction, zoom in and zoom out', () => {
    const dirs = new Set<string>()
    let zoomIn = 0
    for (const id of ids) {
      const c = kenBurnsChoice(id)
      dirs.add(`${c.direction.x},${c.direction.y}`)
      if (c.zoomIn) zoomIn += 1
    }
    expect(dirs.size).toBe(PAN_DIRECTIONS.length)
    expect(zoomIn).toBeGreaterThan(ids.length * 0.3)
    expect(zoomIn).toBeLessThan(ids.length * 0.7)
  })

  it('runs between 1.0 and 1.15, in one direction or the other', () => {
    for (const id of ids) {
      const p = motionPath('ken-burns', id, SCREENS[0])!
      const scales = [p.from.scale, p.to.scale].sort()
      expect(scales).toEqual([1, KEN_BURNS_SCALE])
      expect(KEN_BURNS_SCALE).toBe(1.15)
      // The still end is at rest, centred.
      const rest = p.from.scale === 1 ? p.from : p.to
      expect(rest.x).toBeCloseTo(0, 9)
      expect(rest.y).toBeCloseTo(0, 9)
      // It does pan: some offset at the zoomed end.
      const far = p.from.scale === 1 ? p.to : p.from
      expect(Math.abs(far.x) + Math.abs(far.y)).toBeGreaterThan(0)
    }
  })
})

describe('the scale always covers the pan (no empty edge, at any moment)', () => {
  it('cover: the whole layer stays covered at both ends and at every point between, on every screen', () => {
    for (const screen of SCREENS)
      for (const motion of ['slow-zoom', 'ken-burns'] as const)
        for (const id of ids) {
          const path = motionPath(motion, id, screen)!
          expect(covers(path.from, screen)).toBe(true)
          expect(covers(path.to, screen)).toBe(true)
          for (let t = 0; t <= 1; t += 0.05) {
            const pose = {
              scale: path.from.scale + (path.to.scale - path.from.scale) * t,
              x: path.from.x + (path.to.x - path.from.x) * t,
              y: path.from.y + (path.to.y - path.from.y) * t,
            }
            expect(covers(pose, screen)).toBe(true)
          }
        }
  })

  it('contain: zoom starts from the fitted size and the fitted photo stays covered', () => {
    const layer = { width: 1024, height: 768 }
    for (const aspect of [0.5, 0.75, 1, 1.333, 1.5, 2.4]) {
      const fitted = containedSize(layer, aspect)
      expect(fitted.width).toBeLessThanOrEqual(layer.width + 1e-9)
      expect(fitted.height).toBeLessThanOrEqual(layer.height + 1e-9)
      expect(fitted.width / fitted.height).toBeCloseTo(aspect, 9)
      // One side touches the layer.
      expect(Math.max(fitted.width / layer.width, fitted.height / layer.height)).toBeCloseTo(1, 9)
      for (const id of ids.slice(0, 60)) {
        const path = motionPath('ken-burns', id, fitted)!
        expect(covers(path.from, fitted)).toBe(true)
        expect(covers(path.to, fitted)).toBe(true)
        // The pan is bound by the fitted size, so it is never more than the layer's own.
        const layerPath = motionPath('ken-burns', id, layer)!
        expect(Math.abs(path.to.x)).toBeLessThanOrEqual(Math.abs(layerPath.to.x) + 1e-9)
        expect(Math.abs(path.to.y)).toBeLessThanOrEqual(Math.abs(layerPath.to.y) + 1e-9)
      }
    }
  })

  it('the pan is only part of what the zoom leaves room for, and none at scale 1', () => {
    const room = maxOffset(KEN_BURNS_SCALE, SCREENS[0])
    expect(room.x).toBeCloseTo(0.075 * 1024, 9)
    expect(room.y).toBeCloseTo(0.075 * 768, 9)
    expect(KEN_BURNS_PAN_USE).toBeLessThan(1)
    expect(maxOffset(1, SCREENS[0])).toEqual({ x: 0, y: 0 })
    expect(covers({ scale: 1, x: 0.5, y: 0 }, SCREENS[0])).toBe(false)
    expect(covers({ scale: 0.99, x: 0, y: 0 }, SCREENS[0])).toBe(false)
    for (const id of ids) {
      const p = motionPath('ken-burns', id, SCREENS[0])!
      const far = p.from.scale > 1 ? p.from : p.to
      expect(Math.abs(far.x)).toBeLessThanOrEqual(room.x * KEN_BURNS_PAN_USE + 1e-9)
      expect(Math.abs(far.y)).toBeLessThanOrEqual(room.y * KEN_BURNS_PAN_USE + 1e-9)
    }
  })

  it('a layer whose size is not known yet only zooms (no pan to get wrong)', () => {
    for (const id of ids.slice(0, 20)) {
      const p = motionPath('ken-burns', id, { width: 0, height: 0 })!
      expect(Math.abs(p.from.x) + Math.abs(p.from.y) + Math.abs(p.to.x) + Math.abs(p.to.y)).toBe(0)
    }
  })
})
