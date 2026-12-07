/**
 * Pure math behind photo preprocessing for OCR: orientation mapping, downscale
 * factors and grayscale plus contrast normalisation. No DOM access, so it is
 * unit tested directly; preprocess.ts applies it to a canvas.
 */

/** Longest side, in pixels, a photo is scaled down to before OCR. */
export const MAX_OCR_SIDE = 2000

export type ExifOrientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8

export interface ScaledSize {
  width: number
  height: number
  /** 1 when the image is already small enough (never scales up). */
  scale: number
}

export function computeScaledSize(width: number, height: number, maxSide: number = MAX_OCR_SIDE): ScaledSize {
  if (!(width > 0) || !(height > 0)) return { width: 0, height: 0, scale: 1 }
  const longest = Math.max(width, height)
  if (longest <= maxSide) return { width: Math.round(width), height: Math.round(height), scale: 1 }
  const scale = maxSide / longest
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
  }
}

/** Affine matrix in canvas order: [a, b, c, d, e, f] (x' = ax + cy + e, y' = bx + dy + f). */
export type Matrix = [number, number, number, number, number, number]

/** True when the orientation swaps width and height (a quarter turn). */
export function swapsAxes(orientation: number): boolean {
  return orientation >= 5 && orientation <= 8
}

/**
 * Canvas size and transform that draw a `width` x `height` image upright for an
 * EXIF orientation. Use with `ctx.setTransform(...matrix)` then
 * `ctx.drawImage(img, 0, 0, width, height)`.
 */
export function orientationTransform(
  orientation: number,
  width: number,
  height: number
): { canvasWidth: number; canvasHeight: number; matrix: Matrix } {
  const w = width
  const h = height
  switch (orientation) {
    case 2: return { canvasWidth: w, canvasHeight: h, matrix: [-1, 0, 0, 1, w, 0] }
    case 3: return { canvasWidth: w, canvasHeight: h, matrix: [-1, 0, 0, -1, w, h] }
    case 4: return { canvasWidth: w, canvasHeight: h, matrix: [1, 0, 0, -1, 0, h] }
    case 5: return { canvasWidth: h, canvasHeight: w, matrix: [0, 1, 1, 0, 0, 0] }
    case 6: return { canvasWidth: h, canvasHeight: w, matrix: [0, 1, -1, 0, h, 0] }
    case 7: return { canvasWidth: h, canvasHeight: w, matrix: [0, -1, -1, 0, h, w] }
    case 8: return { canvasWidth: h, canvasHeight: w, matrix: [0, -1, 1, 0, 0, w] }
    default: return { canvasWidth: w, canvasHeight: h, matrix: [1, 0, 0, 1, 0, 0] }
  }
}

/** Apply a matrix to a point (used by tests and for sanity checks). */
export function applyMatrix(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
}

/**
 * Which EXIF rotation still has to be applied by us.
 *
 * Every current browser (Chrome 81+, Firefox 77+, Safari 13.1+) rotates JPEGs
 * itself when an `<img>` is drawn to a canvas. Applying the EXIF value on top
 * would rotate twice. So: for orientations that swap axes, compare the decoded
 * size with the size stored in the file; if they are swapped the browser already
 * rotated and nothing is left to do, if they match the browser did not and we
 * apply the rotation ourselves. Orientations 2..4 do not change the size, so
 * they cannot be detected this way; browsers handle them, so we do not touch.
 */
export function orientationToApply(
  exif: number | undefined,
  stored: { width?: number; height?: number } | undefined,
  decoded: { width: number; height: number }
): ExifOrientation {
  if (!exif || exif < 5 || exif > 8) return 1
  if (!stored?.width || !stored?.height) return 1
  if (stored.width === stored.height) return 1
  const sameAsStored = decoded.width === stored.width && decoded.height === stored.height
  return sameAsStored ? (exif as ExifOrientation) : 1
}

export interface CanvasPlan {
  /** Final canvas size. */
  canvasWidth: number
  canvasHeight: number
  /** Size to draw the (unrotated) source at before the matrix is applied. */
  drawWidth: number
  drawHeight: number
  matrix: Matrix
  /** Scale factor against the oriented source (1 = not downscaled). */
  scale: number
}

/** Combine orientation and downscaling into one canvas plan. */
export function planCanvas(
  sourceWidth: number,
  sourceHeight: number,
  orientation: number,
  maxSide: number = MAX_OCR_SIDE
): CanvasPlan {
  const orientedW = swapsAxes(orientation) ? sourceHeight : sourceWidth
  const orientedH = swapsAxes(orientation) ? sourceWidth : sourceHeight
  const { scale } = computeScaledSize(orientedW, orientedH, maxSide)
  const drawWidth = Math.max(1, Math.round(sourceWidth * scale))
  const drawHeight = Math.max(1, Math.round(sourceHeight * scale))
  const { canvasWidth, canvasHeight, matrix } = orientationTransform(orientation, drawWidth, drawHeight)
  return { canvasWidth, canvasHeight, drawWidth, drawHeight, matrix, scale }
}

/**
 * Convert RGBA pixels to grayscale in place and stretch the contrast so the 1st
 * to 99th percentile of brightness spans 0..255. Faded print and phone shadows
 * lose their grey cast; already contrasty scans are left almost unchanged.
 * Returns the percentile bounds used.
 */
export function normalizeGrayscaleContrast(
  data: Uint8ClampedArray,
  lowPercentile = 0.01,
  highPercentile = 0.99
): { low: number; high: number } {
  const pixels = Math.floor(data.length / 4)
  if (pixels === 0) return { low: 0, high: 255 }

  const histogram = new Uint32Array(256)
  for (let i = 0; i < pixels; i++) {
    const o = i * 4
    // Composite on white so transparent areas read as paper, not black.
    const a = data[o + 3] / 255
    const r = data[o] * a + 255 * (1 - a)
    const g = data[o + 1] * a + 255 * (1 - a)
    const b = data[o + 2] * a + 255 * (1 - a)
    const y = Math.round(0.299 * r + 0.587 * g + 0.114 * b)
    data[o] = data[o + 1] = data[o + 2] = y
    data[o + 3] = 255
    histogram[y]++
  }

  const percentile = (p: number) => {
    const target = p * pixels
    let acc = 0
    for (let v = 0; v < 256; v++) {
      acc += histogram[v]
      if (acc >= target) return v
    }
    return 255
  }
  const low = percentile(lowPercentile)
  const high = percentile(highPercentile)
  // A flat image has nothing to stretch; keep the grayscale as is.
  if (high - low < 16) return { low, high }

  const range = high - low
  const lut = new Uint8ClampedArray(256)
  for (let v = 0; v < 256; v++) lut[v] = Math.round(((v - low) * 255) / range)
  for (let i = 0; i < pixels; i++) {
    const o = i * 4
    const v = lut[data[o]]
    data[o] = data[o + 1] = data[o + 2] = v
  }
  return { low, high }
}
