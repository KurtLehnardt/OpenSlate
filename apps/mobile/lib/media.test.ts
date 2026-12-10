import { describe, expect, it } from 'vitest'
import {
  MEDIA_DIR,
  isIsoUtc,
  isMediaType,
  isSafeMediaFileName,
  mediaFileName,
  mediaTypeOfExtension,
  toTakenAt,
} from './media'

describe('isSafeMediaFileName', () => {
  it.each(['a.jpg', 'IMG_0001.HEIC', 'f3c1e2d4-0a1b-4c2d-8e3f-0123456789ab.mov', 'x.y.png', 'a-b_c.mp4', 'x'.repeat(117) + '.jpg'])(
    'accepts %j',
    (name) => expect(isSafeMediaFileName(name)).toBe(true)
  )

  it.each([
    ['a parent folder', '../a.jpg'],
    ['a parent folder in the middle', 'a/../b.jpg'],
    ['a sub folder', 'a/b.jpg'],
    ['a Windows separator', 'a\\b.jpg'],
    ['an absolute path', '/etc/a.jpg'],
    ['a file uri', 'file:///a.jpg'],
    ['two dots', 'a..jpg'],
    ['a leading dot', '.a.jpg'],
    ['a leading dash', '-a.jpg'],
    ['a space', 'a b.jpg'],
    ['a NUL', 'a\u0000.jpg'],
    ['a non-ASCII letter', 'é.jpg'],
    ['an unknown extension', 'a.exe'],
    ['an extension of a reward-only kind', 'a.txt'],
    ['no extension', 'abc'],
    ['an empty name', ''],
    ['122 characters', 'x'.repeat(118) + '.jpg'],
  ])('rejects %s', (_label, name) => expect(isSafeMediaFileName(name)).toBe(false))

  it('rejects non-strings', () => {
    for (const v of [null, undefined, 1, {}, ['a.jpg']]) expect(isSafeMediaFileName(v)).toBe(false)
  })

  it('checks the extension against the type when one is given', () => {
    expect(isSafeMediaFileName('a.jpg', 'photo')).toBe(true)
    expect(isSafeMediaFileName('a.mov', 'video')).toBe(true)
    expect(isSafeMediaFileName('a.mov', 'photo')).toBe(false)
    expect(isSafeMediaFileName('a.png', 'video')).toBe(false)
  })
})

describe('media types and names', () => {
  it('maps extensions to types, case-insensitively', () => {
    expect(mediaTypeOfExtension('JPEG')).toBe('photo')
    expect(mediaTypeOfExtension('heic')).toBe('photo')
    expect(mediaTypeOfExtension('MP4')).toBe('video')
    expect(mediaTypeOfExtension('pdf')).toBeNull()
    expect(mediaTypeOfExtension(null)).toBeNull()
    expect(isMediaType('photo')).toBe(true)
    expect(isMediaType('audio')).toBe(false)
  })

  it('builds a stored name from an id and an extension, and refuses a bad one', () => {
    expect(MEDIA_DIR).toBe('photos')
    expect(mediaFileName('abc', 'JPEG')).toBe('abc.jpg')
    expect(mediaFileName('abc', 'MOV')).toBe('abc.mov')
    expect(() => mediaFileName('../abc', 'jpg')).toThrow(/Invalid media file name/)
    expect(() => mediaFileName('abc', 'exe')).toThrow(/Invalid media file name/)
  })
})

describe('taken_at', () => {
  it('accepts only the stored ISO shape of a real instant', () => {
    expect(isIsoUtc('2026-12-05T17:04:11.123Z')).toBe(true)
    for (const v of ['2026-12-05', '2026-12-05T17:04:11Z', '2026-12-05T17:04:11.123+01:00', '2026-02-30T00:00:00.000Z', 5, null]) {
      expect(isIsoUtc(v), String(v)).toBe(false)
    }
  })

  it('normalises dates, epoch ms and parseable strings to UTC, keeps null/undefined, and refuses junk', () => {
    expect(toTakenAt(new Date('2026-12-05T17:04:11.123Z'))).toBe('2026-12-05T17:04:11.123Z')
    expect(toTakenAt(0)).toBe('1970-01-01T00:00:00.000Z')
    expect(toTakenAt('2026-12-05T10:00:00+13:00')).toBe('2026-12-04T21:00:00.000Z')
    expect(toTakenAt(null)).toBeNull()
    expect(toTakenAt(undefined)).toBeUndefined()
    expect(() => toTakenAt('yesterday')).toThrow(/Invalid taken_at/)
    expect(() => toTakenAt(Number.NaN)).toThrow(/Invalid taken_at/)
    expect(() => toTakenAt(Date.UTC(10_000, 0, 1))).toThrow(/Invalid taken_at/)
  })
})
