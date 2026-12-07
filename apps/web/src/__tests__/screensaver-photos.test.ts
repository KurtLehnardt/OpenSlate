import { describe, it, expect } from 'vitest'
import {
  shouldRefreshPhotoUrls,
  mergeFreshPhotoUrls,
  PHOTO_URL_MAX_AGE_MS,
} from '@/lib/screensaver-photos'

describe('shouldRefreshPhotoUrls', () => {
  it('refreshes when never fetched', () => {
    expect(shouldRefreshPhotoUrls(0, 1_000)).toBe(true)
  })
  it('does not refresh while fresh', () => {
    expect(shouldRefreshPhotoUrls(1_000, 1_000 + PHOTO_URL_MAX_AGE_MS - 1)).toBe(false)
  })
  it('refreshes at the max age, well inside the one-hour signed URL expiry', () => {
    expect(PHOTO_URL_MAX_AGE_MS).toBeLessThan(60 * 60 * 1000)
    expect(shouldRefreshPhotoUrls(1_000, 1_000 + PHOTO_URL_MAX_AGE_MS)).toBe(true)
  })
  it('refreshes when the clock went backwards', () => {
    expect(shouldRefreshPhotoUrls(5_000, 1_000)).toBe(true)
  })
})

describe('mergeFreshPhotoUrls', () => {
  const p = (id: string, v: string) => ({
    id,
    url: `u-${v}`,
    original_url: `o-${v}`,
    thumbnail_url: `t-${v}`,
    name: id,
  })

  it('swaps URLs but keeps order and other fields', () => {
    const prev = [p('a', '1'), p('b', '1'), p('c', '1')]
    const fresh = [p('c', '2'), p('a', '2'), p('b', '2')]
    const out = mergeFreshPhotoUrls(prev, fresh)
    expect(out.map((x) => x.id)).toEqual(['a', 'b', 'c'])
    expect(out.map((x) => x.url)).toEqual(['u-2', 'u-2', 'u-2'])
    expect(out[0].original_url).toBe('o-2')
    expect(out[0].thumbnail_url).toBe('t-2')
    expect(out[0].name).toBe('a')
  })

  it('keeps photos missing from the fresh set', () => {
    const out = mergeFreshPhotoUrls([p('a', '1'), p('b', '1')], [p('a', '2')])
    expect(out[1].url).toBe('u-1')
  })
})
