import { describe, expect, it } from 'vitest'
import {
  IMAGE_JPEG_QUALITY,
  MAX_IMAGE_LONG_EDGE,
  MAX_SOURCE_IMAGE_BYTES,
  MAX_STORED_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  MAX_VIDEO_SECONDS,
  RECIPE_IMAGE_LONG_EDGE,
  fitLongEdge,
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
    expect(MAX_IMAGE_LONG_EDGE).toBe(2048)
    expect(RECIPE_IMAGE_LONG_EDGE).toBe(1600)
    expect(IMAGE_JPEG_QUALITY).toBe(0.85)
    expect(MAX_SOURCE_IMAGE_BYTES).toBe(50 * MB)
    expect(MAX_STORED_IMAGE_BYTES).toBe(10 * MB)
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
    expect(fitLongEdge(2048, 1000)).toBeNull()
    expect(fitLongEdge(10, 2048)).toBeNull()
    for (const [w, h] of [[0, 5], [5, 0], [Number.NaN, 5], [-1, 5]]) expect(fitLongEdge(w, h)).toBeNull()
  })

  it('shrinks to 2048 on the long edge, keeping the aspect ratio and orientation', () => {
    expect(fitLongEdge(8064, 6048)).toEqual({ width: 2048, height: 1536 })
    expect(fitLongEdge(6048, 8064)).toEqual({ width: 1536, height: 2048 })
    expect(fitLongEdge(2049, 2049)).toEqual({ width: 2048, height: 2048 })
  })

  it('never drops a side below 1 pixel and honours a custom edge', () => {
    expect(fitLongEdge(100000, 10)).toEqual({ width: 2048, height: 1 })
    expect(fitLongEdge(4000, 3000, RECIPE_IMAGE_LONG_EDGE)).toEqual({ width: 1600, height: 1200 })
  })
})
