import { describe, it, expect } from 'vitest'
import {
  MAX_OCR_SIDE,
  applyMatrix,
  computeScaledSize,
  normalizeGrayscaleContrast,
  orientationToApply,
  orientationTransform,
  planCanvas,
  swapsAxes,
  type Matrix,
} from '@/lib/ocr/image-math'

describe('computeScaledSize', () => {
  it('leaves small images alone and never upscales', () => {
    expect(computeScaledSize(800, 600)).toEqual({ width: 800, height: 600, scale: 1 })
    expect(computeScaledSize(MAX_OCR_SIDE, 10)).toEqual({ width: MAX_OCR_SIDE, height: 10, scale: 1 })
  })

  it('scales a 12 MP landscape photo so the long side is 2000', () => {
    const s = computeScaledSize(4000, 3000)
    expect(s.width).toBe(2000)
    expect(s.height).toBe(1500)
    expect(s.scale).toBeCloseTo(0.5)
  })

  it('scales a portrait photo by its long side', () => {
    const s = computeScaledSize(3024, 4032)
    expect(s.height).toBe(2000)
    expect(s.width).toBe(1500)
  })

  it('keeps at least one pixel on a very thin image', () => {
    const s = computeScaledSize(100000, 3)
    expect(s.width).toBe(2000)
    expect(s.height).toBe(1)
  })

  it('handles zero or invalid sizes', () => {
    expect(computeScaledSize(0, 100).width).toBe(0)
    expect(computeScaledSize(NaN, 100).width).toBe(0)
  })

  it('honours a custom limit', () => {
    expect(computeScaledSize(1000, 500, 250)).toMatchObject({ width: 250, height: 125 })
  })
})

describe('orientationTransform', () => {
  const W = 40
  const H = 20
  const corners: Array<[number, number]> = [
    [0, 0],
    [W, 0],
    [0, H],
    [W, H],
  ]

  it('is the identity for orientation 1 and unknown values', () => {
    expect(orientationTransform(1, W, H)).toEqual({ canvasWidth: W, canvasHeight: H, matrix: [1, 0, 0, 1, 0, 0] })
    expect(orientationTransform(0, W, H).matrix).toEqual([1, 0, 0, 1, 0, 0])
    expect(orientationTransform(99, W, H).matrix).toEqual([1, 0, 0, 1, 0, 0])
  })

  it('swaps the canvas size for quarter turns only', () => {
    for (const o of [1, 2, 3, 4]) {
      const t = orientationTransform(o, W, H)
      expect([t.canvasWidth, t.canvasHeight]).toEqual([W, H])
      expect(swapsAxes(o)).toBe(false)
    }
    for (const o of [5, 6, 7, 8]) {
      const t = orientationTransform(o, W, H)
      expect([t.canvasWidth, t.canvasHeight]).toEqual([H, W])
      expect(swapsAxes(o)).toBe(true)
    }
  })

  it('maps every corner of the source inside the canvas, for all eight orientations', () => {
    for (let o = 1; o <= 8; o++) {
      const t = orientationTransform(o, W, H)
      const mapped = corners.map(([x, y]) => applyMatrix(t.matrix, x, y))
      for (const [x, y] of mapped) {
        expect(x).toBeGreaterThanOrEqual(0)
        expect(x).toBeLessThanOrEqual(t.canvasWidth)
        expect(y).toBeGreaterThanOrEqual(0)
        expect(y).toBeLessThanOrEqual(t.canvasHeight)
      }
      // Four distinct corners stay four distinct corners.
      expect(new Set(mapped.map((p) => p.join(','))).size).toBe(4)
    }
  })

  it('orientation 6 (phone held upright, rotate 90 clockwise): top-left goes to top-right', () => {
    const t = orientationTransform(6, W, H)
    expect(applyMatrix(t.matrix, 0, 0)).toEqual([H, 0])
    expect(applyMatrix(t.matrix, W, 0)).toEqual([H, W])
    expect(applyMatrix(t.matrix, 0, H)).toEqual([0, 0])
  })

  it('orientation 8 (rotate 270 clockwise): top-left goes to bottom-left', () => {
    const t = orientationTransform(8, W, H)
    expect(applyMatrix(t.matrix, 0, 0)).toEqual([0, W])
    expect(applyMatrix(t.matrix, W, 0)).toEqual([0, 0])
  })

  it('orientation 3 (upside down): top-left goes to bottom-right', () => {
    const t = orientationTransform(3, W, H)
    expect(applyMatrix(t.matrix, 0, 0)).toEqual([W, H])
  })

  it('orientation 2 mirrors horizontally and 4 mirrors vertically', () => {
    expect(applyMatrix(orientationTransform(2, W, H).matrix, 0, 0)).toEqual([W, 0])
    expect(applyMatrix(orientationTransform(4, W, H).matrix, 0, 0)).toEqual([0, H])
  })

  it('applying 6 then undoing with 8 gets the corners back (rotations are inverse)', () => {
    const six = orientationTransform(6, W, H)
    const eight = orientationTransform(8, six.canvasWidth, six.canvasHeight)
    for (const [x, y] of corners) {
      const [ax, ay] = applyMatrix(six.matrix, x, y)
      const [bx, by] = applyMatrix(eight.matrix as Matrix, ax, ay)
      expect([bx, by]).toEqual([x, y])
    }
  })
})

describe('orientationToApply', () => {
  const stored = { width: 4000, height: 3000 }

  it('does nothing without EXIF or for orientations that need no rotation', () => {
    expect(orientationToApply(undefined, stored, { width: 4000, height: 3000 })).toBe(1)
    expect(orientationToApply(1, stored, { width: 4000, height: 3000 })).toBe(1)
    expect(orientationToApply(3, stored, { width: 4000, height: 3000 })).toBe(1)
  })

  it('does not rotate twice when the browser already rotated (decoded size is swapped)', () => {
    expect(orientationToApply(6, stored, { width: 3000, height: 4000 })).toBe(1)
  })

  it('rotates when the browser ignored EXIF (decoded size equals stored size)', () => {
    expect(orientationToApply(6, stored, { width: 4000, height: 3000 })).toBe(6)
    expect(orientationToApply(8, stored, { width: 4000, height: 3000 })).toBe(8)
  })

  it('does nothing when the stored size is unknown or the image is square', () => {
    expect(orientationToApply(6, undefined, { width: 10, height: 20 })).toBe(1)
    expect(orientationToApply(6, { width: 500, height: 500 }, { width: 500, height: 500 })).toBe(1)
  })
})

describe('planCanvas', () => {
  it('downscales and rotates together: 4000x3000 with orientation 6 becomes 1500x2000', () => {
    const plan = planCanvas(4000, 3000, 6)
    expect(plan.canvasWidth).toBe(1500)
    expect(plan.canvasHeight).toBe(2000)
    expect(plan.drawWidth).toBe(2000)
    expect(plan.drawHeight).toBe(1500)
    expect(plan.scale).toBeCloseTo(0.5)
  })

  it('keeps small images at full size', () => {
    const plan = planCanvas(800, 600, 1)
    expect([plan.canvasWidth, plan.canvasHeight, plan.drawWidth, plan.drawHeight, plan.scale]).toEqual([800, 600, 800, 600, 1])
  })

  it('the transformed source fills the canvas exactly', () => {
    for (let o = 1; o <= 8; o++) {
      const plan = planCanvas(3000, 2000, o)
      const [x1, y1] = applyMatrix(plan.matrix, 0, 0)
      const [x2, y2] = applyMatrix(plan.matrix, plan.drawWidth, plan.drawHeight)
      const minX = Math.min(x1, x2)
      const maxX = Math.max(x1, x2)
      const minY = Math.min(y1, y2)
      const maxY = Math.max(y1, y2)
      expect([minX, minY]).toEqual([0, 0])
      expect([maxX, maxY]).toEqual([plan.canvasWidth, plan.canvasHeight])
    }
  })
})

function rgba(...pixels: Array<[number, number, number, number?]>): Uint8ClampedArray {
  const out = new Uint8ClampedArray(pixels.length * 4)
  pixels.forEach(([r, g, b, a = 255], i) => out.set([r, g, b, a], i * 4))
  return out
}

describe('normalizeGrayscaleContrast', () => {
  it('converts to grayscale with luma weights', () => {
    const data = rgba([255, 0, 0], [0, 255, 0], [0, 0, 255])
    normalizeGrayscaleContrast(data)
    // Flat range (all within 16 of each other is false here, so values are stretched);
    // the channels must at least be equal for every pixel.
    for (let i = 0; i < 3; i++) {
      expect(data[i * 4]).toBe(data[i * 4 + 1])
      expect(data[i * 4]).toBe(data[i * 4 + 2])
      expect(data[i * 4 + 3]).toBe(255)
    }
  })

  it('stretches a washed out photo to the full range', () => {
    // Greys between 100 and 160: low contrast, like a faded print.
    const values = Array.from({ length: 100 }, (_, i) => 100 + Math.round((i * 60) / 99))
    const data = rgba(...values.map((v) => [v, v, v] as [number, number, number]))
    const { low, high } = normalizeGrayscaleContrast(data)
    expect(low).toBeGreaterThanOrEqual(100)
    expect(high).toBeLessThanOrEqual(160)
    const out = Array.from({ length: 100 }, (_, i) => data[i * 4])
    expect(Math.min(...out)).toBe(0)
    expect(Math.max(...out)).toBe(255)
    // Order is preserved.
    for (let i = 1; i < out.length; i++) expect(out[i]).toBeGreaterThanOrEqual(out[i - 1])
  })

  it('leaves a flat image flat instead of amplifying noise', () => {
    const data = rgba(...Array.from({ length: 50 }, () => [128, 128, 128] as [number, number, number]))
    normalizeGrayscaleContrast(data)
    expect(Array.from(data.filter((_, i) => i % 4 === 0))).toEqual(Array(50).fill(128))
  })

  it('treats transparent pixels as white paper', () => {
    const data = rgba([0, 0, 0, 0], [0, 0, 0, 255])
    normalizeGrayscaleContrast(data)
    expect(data[0]).toBeGreaterThan(data[4])
    expect(data[3]).toBe(255)
  })

  it('does not throw on empty data', () => {
    expect(normalizeGrayscaleContrast(new Uint8ClampedArray(0))).toEqual({ low: 0, high: 255 })
  })
})
