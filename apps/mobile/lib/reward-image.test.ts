import { describe, expect, it } from 'vitest'
import {
  ALLOWED_IMAGE_EXTENSIONS,
  IMAGE_DIMENSIONS_MESSAGE,
  IMAGE_TOO_LARGE_MESSAGE,
  IMAGE_UNREADABLE_MESSAGE,
  IMAGE_TYPE_MESSAGE,
  MAX_REWARD_IMAGE_BYTES,
  REWARD_ICONS,
  buildFileValue,
  buildIconValue,
  checkPickedImage,
  imageDimensionsError,
  imageExtensionOf,
  isSafeRewardImageName,
  isWithinImageSizeCap,
  parseRewardImage,
  rewardImageFileName,
  rewardImageFileNameOf,
} from './reward-image'

describe('icon registry', () => {
  it('has about 16 to 18 icons with unique keys, labels and glyphs', () => {
    expect(REWARD_ICONS.length).toBeGreaterThanOrEqual(16)
    expect(REWARD_ICONS.length).toBeLessThanOrEqual(18)
    for (const field of ['key', 'label', 'icon'] as const) {
      expect(new Set(REWARD_ICONS.map((i) => i[field])).size).toBe(REWARD_ICONS.length)
    }
  })

  it('has every key the issue names and friendly labels', () => {
    const keys = REWARD_ICONS.map((i) => i.key)
    for (const k of ['ice-cream', 'movie-night', 'screen-time', 'video-game', 'toy', 'outing', 'money', 'treat', 'pizza', 'sleepover', 'book', 'music', 'bike', 'pet', 'trophy', 'star', 'gift']) {
      expect(keys).toContain(k)
    }
    for (const i of REWARD_ICONS) {
      expect(i.label.length).toBeGreaterThan(2)
      expect(i.color).toMatch(/^#[0-9A-F]{6}$/i)
    }
  })

  it('every key survives build then parse', () => {
    for (const i of REWARD_ICONS) {
      const parsed = parseRewardImage(buildIconValue(i.key))
      expect(parsed).toEqual({ kind: 'icon', key: i.key, icon: i })
    }
  })
})

describe('parseRewardImage', () => {
  it('treats empty values as none', () => {
    for (const v of [null, undefined, '', '   ']) expect(parseRewardImage(v)).toEqual({ kind: 'none' })
  })

  it('reads icons, files and old urls', () => {
    expect(parseRewardImage('icon:pizza')).toMatchObject({ kind: 'icon', key: 'pizza' })
    expect(parseRewardImage('file:abc-123.jpg')).toEqual({ kind: 'file', name: 'abc-123.jpg' })
    expect(parseRewardImage('https://example.com/a.png')).toEqual({ kind: 'url', url: 'https://example.com/a.png' })
    expect(parseRewardImage('http://example.com/a.png')).toEqual({ kind: 'url', url: 'http://example.com/a.png' })
    expect(parseRewardImage('  icon:toy ')).toMatchObject({ kind: 'icon', key: 'toy' })
  })

  it('falls back to none for anything else', () => {
    for (const v of ['icon:nope', 'icon:', 'file:', 'ftp://x/y.png', 'javascript:alert(1)', 'random text', 'https://', 'https://a b']) {
      expect(parseRewardImage(v)).toEqual({ kind: 'none' })
    }
  })

  it('rejects file references that could leave the reward-images folder', () => {
    for (const v of ['file:../secret.png', 'file:a/b.png', 'file:..\\x.png', 'file:/etc/passwd.png', 'file:.hidden.png', 'file:a..b.png', 'file:x.txt', 'file:noext', 'file:x.png%2F..']) {
      expect(parseRewardImage(v)).toEqual({ kind: 'none' })
    }
  })
})

describe('build helpers', () => {
  it('builds icon and file values', () => {
    expect(buildIconValue('gift')).toBe('icon:gift')
    expect(buildFileValue('x.png')).toBe('file:x.png')
  })

  it('refuses unknown icons and unsafe names', () => {
    expect(() => buildIconValue('nope')).toThrow()
    expect(() => buildFileValue('../x.png')).toThrow()
    expect(() => buildFileValue('x.exe')).toThrow()
  })

  it('names stored pictures from a unique id and a normalised extension', () => {
    expect(rewardImageFileName('0f8c', 'JPEG')).toBe('0f8c.jpg')
    expect(rewardImageFileName('0f8c', 'png')).toBe('0f8c.png')
    expect(() => rewardImageFileName('0f8c', 'exe')).toThrow()
    expect(isSafeRewardImageName(rewardImageFileName('0f8c-1111', 'heic'))).toBe(true)
  })

  it('extracts the file name only for file values', () => {
    expect(rewardImageFileNameOf('file:a.png')).toBe('a.png')
    expect(rewardImageFileNameOf('icon:toy')).toBeNull()
    expect(rewardImageFileNameOf('https://x.test/a.png')).toBeNull()
    expect(rewardImageFileNameOf(null)).toBeNull()
  })
})

describe('checkPickedImage', () => {
  it('accepts each allowed extension, any case', () => {
    for (const ext of ALLOWED_IMAGE_EXTENSIONS) {
      expect(checkPickedImage({ name: `IMG_1.${ext.toUpperCase()}`, size: 1000 })).toEqual({ ok: true, ext })
    }
  })

  it('uses the mime type when the name has no usable extension', () => {
    expect(checkPickedImage({ name: 'photo', mimeType: 'image/jpeg', size: 10 })).toEqual({ ok: true, ext: 'jpg' })
    expect(checkPickedImage({ name: 'photo.bin', mimeType: 'image/png' })).toEqual({ ok: true, ext: 'png' })
  })

  it('rejects other types with a clear message', () => {
    for (const info of [{ name: 'a.pdf' }, { name: 'a.svg', mimeType: 'image/svg+xml' }, { name: 'a.exe', mimeType: 'application/octet-stream' }, {}]) {
      expect(checkPickedImage(info)).toEqual({ ok: false, error: IMAGE_TYPE_MESSAGE })
    }
  })

  it('caps size at 2 MB inclusive', () => {
    expect(checkPickedImage({ name: 'a.png', size: MAX_REWARD_IMAGE_BYTES })).toMatchObject({ ok: true })
    expect(checkPickedImage({ name: 'a.png', size: MAX_REWARD_IMAGE_BYTES + 1 })).toEqual({ ok: false, error: IMAGE_TOO_LARGE_MESSAGE })
    expect(isWithinImageSizeCap(MAX_REWARD_IMAGE_BYTES)).toBe(true)
    expect(isWithinImageSizeCap(MAX_REWARD_IMAGE_BYTES + 1)).toBe(false)
    expect(isWithinImageSizeCap(Number.NaN)).toBe(false)
  })

  it('finds extensions in names and paths', () => {
    expect(imageExtensionOf('a/b/c.PNG')).toBe('png')
    expect(imageExtensionOf('noext')).toBeNull()
  })
})

describe('imageDimensionsError', () => {
  it('allows up to 4096 pixels on a side', () => {
    expect(imageDimensionsError(4096, 4096)).toBeNull()
    expect(imageDimensionsError(100, 3000)).toBeNull()
  })

  it('rejects a longer side with a short message', () => {
    expect(imageDimensionsError(4097, 10)).toBe(IMAGE_DIMENSIONS_MESSAGE)
    expect(imageDimensionsError(10, 8000)).toBe(IMAGE_DIMENSIONS_MESSAGE)
  })

  it('rejects an unreadable size', () => {
    for (const [w, h] of [[0, 10], [10, 0], [Number.NaN, 5], [-1, 5]]) {
      expect(imageDimensionsError(w, h)).toBe(IMAGE_UNREADABLE_MESSAGE)
    }
  })
})
