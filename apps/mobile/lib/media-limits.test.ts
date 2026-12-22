import { describe, expect, it } from 'vitest'
import {
  IMAGE_JPEG_QUALITY,
  MAX_IMAGE_LONG_EDGE,
  MAX_SOURCE_IMAGE_BYTES,
  MAX_STORED_IMAGE_BYTES,
  LEGACY_MAX_VIDEO_SECONDS,
  MAX_VIDEO_BYTES,
  MAX_VIDEO_SECONDS,
  RECIPE_IMAGE_LONG_EDGE,
  fitLongEdge,
  isSourceImageTooManyPixels,
  sourceImagePixelsMessage,
  storedImageTooBigMessage,
  isSourceImageTooBig,
  sourceImageTooBigMessage,
  videoTooBigMessage,
  videoTooLongMessage,
} from './media-limits'
import { MAX_PHOTO_SIDE } from './photo-import'
import { MAX_RECIPE_IMAGE_SIDE } from './recipe-image'
import * as video from './video'

const MB = 1024 * 1024

describe('media limits', () => {
  it('has the chosen values', () => {
    expect(MAX_IMAGE_LONG_EDGE).toBe(2732)
    expect(RECIPE_IMAGE_LONG_EDGE).toBe(1600)
    expect(IMAGE_JPEG_QUALITY).toBe(0.85)
    expect(MAX_SOURCE_IMAGE_BYTES).toBe(50 * MB)
    expect(MAX_STORED_IMAGE_BYTES).toBe(6 * MB)
    expect(MAX_VIDEO_BYTES).toBe(100 * MB)
    expect(MAX_VIDEO_SECONDS).toBe(60)
  })

  it('keeps a video within the proposed sync file cap (100 MB) and no longer than the old limits', () => {
    expect(MAX_VIDEO_BYTES).toBeLessThanOrEqual(100 * MB)
    expect(MAX_VIDEO_BYTES).toBeLessThanOrEqual(200 * MB)
    expect(MAX_VIDEO_SECONDS).toBeLessThanOrEqual(120)
  })

  it('is the single source for the other modules', () => {
    expect(MAX_PHOTO_SIDE).toBe(MAX_IMAGE_LONG_EDGE)
    expect(MAX_RECIPE_IMAGE_SIDE).toBe(RECIPE_IMAGE_LONG_EDGE)
    expect(video.MAX_VIDEO_BYTES).toBe(MAX_VIDEO_BYTES)
    expect(video.MAX_VIDEO_SECONDS).toBe(MAX_VIDEO_SECONDS)
  })

  it('keeps the new video length at or under the longest one ever accepted', () => {
    expect(MAX_VIDEO_SECONDS).toBeLessThanOrEqual(LEGACY_MAX_VIDEO_SECONDS)
    expect(LEGACY_MAX_VIDEO_SECONDS).toBe(120)
  })

  it('bounds the decode: 100 MP passes, a huge flat PNG does not', () => {
    expect(isSourceImageTooManyPixels(8064, 6048)).toBe(false)
    expect(isSourceImageTooManyPixels(10000, 10000)).toBe(false)
    expect(isSourceImageTooManyPixels(10001, 10000)).toBe(true)
    expect(isSourceImageTooManyPixels(20000, 20000)).toBe(true)
    for (const [w, h] of [[0, 0], [null, 5], [undefined, undefined], [Number.NaN, 5]] as const) expect(isSourceImageTooManyPixels(w, h)).toBe(false)
    expect(sourceImagePixelsMessage()).toBe('That picture is too large (over 100 megapixels). Choose a smaller one.')
  })

  it('keeps a shrunk picture under the restore limit and names the limit', () => {
    expect(MAX_STORED_IMAGE_BYTES).toBe(6 * MB)
    expect(storedImageTooBigMessage()).toMatch(/larger than 6 MB/)
  })

  it('names the limits in friendly messages', () => {
    expect(sourceImageTooBigMessage()).toBe('That picture is larger than 50 MB. Choose a smaller one.')
    expect(videoTooBigMessage()).toBe('Videos can be at most 100 MB.')
    expect(videoTooLongMessage()).toBe('Videos can be at most 60 seconds long.')
  })

  it('refuses only a known size over the source cap', () => {
    expect(isSourceImageTooBig(MAX_SOURCE_IMAGE_BYTES)).toBe(false)
    expect(isSourceImageTooBig(MAX_SOURCE_IMAGE_BYTES + 1)).toBe(true)
    for (const v of [null, undefined, Number.NaN]) expect(isSourceImageTooBig(v)).toBe(false)
  })
})

describe('fitLongEdge', () => {
  it('returns null when the picture already fits or has no usable size', () => {
    expect(fitLongEdge(2732, 1000)).toBeNull()
    expect(fitLongEdge(10, 2732)).toBeNull()
    for (const [w, h] of [[0, 5], [5, 0], [Number.NaN, 5], [-1, 5]]) expect(fitLongEdge(w, h)).toBeNull()
  })

  it('shrinks to 2732 on the long edge, keeping the aspect ratio and orientation', () => {
    expect(fitLongEdge(8064, 6048)).toEqual({ width: 2732, height: 2049 })
    expect(fitLongEdge(6048, 8064)).toEqual({ width: 2049, height: 2732 })
    expect(fitLongEdge(2733, 2733)).toEqual({ width: 2732, height: 2732 })
  })

  it('never drops a side below 1 pixel and honours a custom edge', () => {
    expect(fitLongEdge(100000, 10)).toEqual({ width: 2732, height: 1 })
    expect(fitLongEdge(4000, 3000, RECIPE_IMAGE_LONG_EDGE)).toEqual({ width: 1600, height: 1200 })
  })
})
