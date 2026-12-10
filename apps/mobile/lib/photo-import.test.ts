import { describe, expect, it } from 'vitest'
import {
  MAX_IMPORT_BATCH,
  MAX_PHOTO_SIDE,
  DOWNSCALE_JPEG_QUALITY,
  PHOTO_TYPE_REASON,
  PHOTO_UNREADABLE_REASON,
  checkPickedPhoto,
  downscaleDecision,
  downscaleTarget,
  importProgressLabel,
  importRoom,
  importSummary,
  photoExtensionOf,
  pickerSelectionLimit,
  planImport,
  takenAtFromExif,
  type PickedAsset,
} from './photo-import'
import { MAX_MEDIA_ITEMS, isSafeMediaFileName, mediaFileName } from './media'

const asset = (over: Partial<PickedAsset> = {}): PickedAsset => ({
  uri: 'file:///cache/ImagePicker/abc.jpeg',
  fileName: 'IMG_0001.JPG',
  mimeType: 'image/jpeg',
  width: 4032,
  height: 3024,
  ...over,
})

describe('safe generated names', () => {
  it('names a picked photo <id>.<ext> and keeps jpeg as jpg', () => {
    expect(mediaFileName('0b1c2d3e', 'JPEG')).toBe('0b1c2d3e.jpg')
    expect(isSafeMediaFileName(mediaFileName('0b1c2d3e', 'heic'), 'photo')).toBe(true)
  })
  it('refuses unsafe ids and extensions', () => {
    expect(() => mediaFileName('../x', 'jpg')).toThrow()
    expect(() => mediaFileName('a/b', 'jpg')).toThrow()
    expect(() => mediaFileName('abc', 'exe')).toThrow()
  })
})

describe('photoExtensionOf', () => {
  it('prefers the file name, then the MIME type, then the uri', () => {
    expect(photoExtensionOf({ uri: 'file:///x', fileName: 'a.HEIC', mimeType: 'image/jpeg' })).toBe('heic')
    expect(photoExtensionOf({ uri: 'file:///x', fileName: 'noext', mimeType: 'image/png' })).toBe('png')
    expect(photoExtensionOf({ uri: 'file:///c/x.jpeg?v=1', fileName: null, mimeType: null })).toBe('jpg')
  })
  it('is null for an unknown type', () => {
    expect(photoExtensionOf({ uri: 'file:///x.mov', fileName: 'a.mov', mimeType: 'video/quicktime' })).toBeNull()
    expect(photoExtensionOf({ uri: 'file:///x', fileName: 'a.exe', mimeType: 'application/x-msdownload' })).toBeNull()
  })
})

describe('downscaleDecision and downscaleTarget', () => {
  it('keeps photos up to 4096 on the longest side', () => {
    expect(downscaleDecision(4096, 3072)).toEqual({ action: 'keep' })
    expect(downscaleDecision(100, MAX_PHOTO_SIDE)).toEqual({ action: 'keep' })
    expect(downscaleDecision(4032, 3024)).toEqual({ action: 'keep' })
  })
  it('shrinks bigger photos to 4096 on the longest side, same aspect ratio', () => {
    expect(downscaleDecision(8064, 6048)).toEqual({ action: 'downscale', width: 4096, height: 3072 })
    expect(downscaleDecision(6048, 8064)).toEqual({ action: 'downscale', width: 3072, height: 4096 })
    expect(downscaleDecision(4097, 4097)).toEqual({ action: 'downscale', width: 4096, height: 4096 })
  })
  it('rounds the short side and never drops it below 1 pixel', () => {
    expect(downscaleTarget(10000, 3)).toEqual({ width: 4096, height: 1 })
    expect(downscaleTarget(9001, 5003)).toEqual({ width: 4096, height: 2277 })
    expect(downscaleTarget(3000, 2000)).toEqual({ width: 3000, height: 2000 })
  })
  it('keeps the aspect ratio within a pixel for many sizes', () => {
    for (const [w, h] of [[8064, 6048], [12000, 9000], [5000, 4999], [4097, 1], [20000, 15000], [7000, 5300]] as const) {
      const t = downscaleTarget(w, h)
      expect(Math.max(t.width, t.height)).toBeLessThanOrEqual(MAX_PHOTO_SIDE)
      expect(Math.abs(t.width / t.height - w / h) / (w / h)).toBeLessThan(1 / Math.min(t.width, t.height) + 1e-9)
    }
  })
  it('refuses only a missing or nonsense size', () => {
    for (const [w, h] of [[0, 0], [null, 10], [10, undefined], [NaN, 5], [-1, 5]] as const) {
      expect(downscaleDecision(w, h)).toEqual({ action: 'reject', reason: PHOTO_UNREADABLE_REASON })
    }
  })
  it('saves shrunk photos as JPEG at quality 0.85', () => {
    expect(DOWNSCALE_JPEG_QUALITY).toBe(0.85)
  })
})

describe('takenAtFromExif', () => {
  const now = new Date('2026-12-10T12:00:00Z')
  it('uses the recorded UTC offset', () => {
    expect(takenAtFromExif({ DateTimeOriginal: '2026:12:05 17:04:11', OffsetTimeOriginal: '-07:00' }, now)).toBe(
      '2026-12-06T00:04:11.000Z'
    )
    expect(takenAtFromExif({ DateTimeOriginal: '2026:12:05 17:04:11', OffsetTimeOriginal: '+05:30' }, now)).toBe(
      '2026-12-05T11:34:11.000Z'
    )
  })
  it('reads local time without an offset', () => {
    const expected = new Date(2026, 11, 5, 17, 4, 11).toISOString()
    expect(takenAtFromExif({ DateTimeOriginal: '2026:12:05 17:04:11' }, now)).toBe(expected)
  })
  it('reads the nested {Exif} block and falls back to other date keys', () => {
    expect(takenAtFromExif({ '{Exif}': { DateTimeOriginal: '2026:01:02 03:04:05', OffsetTimeOriginal: '+00:00' } }, now)).toBe(
      '2026-01-02T03:04:05.000Z'
    )
    expect(takenAtFromExif({ DateTime: '2026:01:02 03:04:05', OffsetTime: '+00:00' }, now)).toBe('2026-01-02T03:04:05.000Z')
  })
  it('prefers DateTimeOriginal, then DateTimeDigitized, then DateTime, each with its own offset', () => {
    const all = {
      DateTimeOriginal: '2026:01:01 10:00:00',
      OffsetTimeOriginal: '+00:00',
      DateTimeDigitized: '2026:02:02 10:00:00',
      OffsetTimeDigitized: '+00:00',
      DateTime: '2026:03:03 10:00:00',
      OffsetTime: '+00:00',
    }
    expect(takenAtFromExif(all, now)).toBe('2026-01-01T10:00:00.000Z')
    expect(takenAtFromExif({ ...all, DateTimeOriginal: undefined as never }, now)).toBe('2026-02-02T10:00:00.000Z')
    expect(takenAtFromExif({ ...all, DateTimeOriginal: 'bad', DateTimeDigitized: undefined as never }, now)).toBe('2026-03-03T10:00:00.000Z')
    // Digitized date with only an Original offset: that offset is not used.
    const local = new Date(2026, 1, 2, 10, 0, 0).toISOString()
    expect(takenAtFromExif({ DateTimeDigitized: '2026:02:02 10:00:00', OffsetTimeOriginal: '+09:00' }, now)).toBe(local)
  })
  it('is null for missing, garbled, impossible, ancient or future dates', () => {
    expect(takenAtFromExif(null, now)).toBeNull()
    expect(takenAtFromExif({}, now)).toBeNull()
    expect(takenAtFromExif({ DateTimeOriginal: 'yesterday' }, now)).toBeNull()
    expect(takenAtFromExif({ DateTimeOriginal: '0000:00:00 00:00:00' }, now)).toBeNull()
    expect(takenAtFromExif({ DateTimeOriginal: '2026:02:31 10:00:00' }, now)).toBeNull()
    expect(takenAtFromExif({ DateTimeOriginal: '2026:02:03 25:00:00' }, now)).toBeNull()
    expect(takenAtFromExif({ DateTimeOriginal: '1850:01:01 00:00:00' }, now)).toBeNull()
    expect(takenAtFromExif({ DateTimeOriginal: '2027:06:01 00:00:00', OffsetTimeOriginal: '+00:00' }, now)).toBeNull()
    expect(takenAtFromExif({ DateTimeOriginal: 12345 as unknown as string }, now)).toBeNull()
  })
})

describe('checkPickedPhoto and planImport', () => {
  it('accepts a normal photo and carries size, ext and date', () => {
    const r = checkPickedPhoto(asset({ exif: { DateTimeOriginal: '2026:12:05 17:04:11', OffsetTimeOriginal: '+00:00' } }), 0)
    expect(r).toMatchObject({ ok: true, item: { ext: 'jpg', width: 4032, height: 3024, takenAt: '2026-12-05T17:04:11.000Z', label: 'IMG_0001.JPG' } })
  })
  it('skips videos and unknown types with a reason', () => {
    expect(checkPickedPhoto(asset({ type: 'video' }), 0)).toMatchObject({ ok: false })
    expect(checkPickedPhoto(asset({ fileName: 'a.bmp', mimeType: 'image/bmp', uri: 'file:///a.bmp' }), 0)).toEqual({
      ok: false,
      skipped: { label: 'a.bmp', reason: PHOTO_TYPE_REASON },
    })
  })
  it('accepts a big photo, marked for shrinking, as a JPEG at the target size, and keeps its EXIF date', () => {
    const r = checkPickedPhoto(
      asset({
        fileName: 'IMG_9000.HEIC',
        mimeType: 'image/heic',
        width: 8064,
        height: 6048,
        exif: { DateTimeOriginal: '2026:12:05 17:04:11', OffsetTimeOriginal: '+00:00' },
      }),
      0
    )
    expect(r).toMatchObject({
      ok: true,
      item: { ext: 'jpg', width: 4096, height: 3072, downscale: { width: 4096, height: 3072 }, takenAt: '2026-12-05T17:04:11.000Z' },
    })
  })
  it('does not mark a photo that fits', () => {
    expect(checkPickedPhoto(asset({ fileName: 'a.heic', mimeType: 'image/heic' }), 0)).toMatchObject({
      ok: true,
      item: { ext: 'heic', downscale: null },
    })
  })
  it('refuses a photo with no usable size', () => {
    expect(checkPickedPhoto(asset({ width: 0, height: 0, fileName: null }), 2)).toEqual({
      ok: false,
      skipped: { label: 'Photo 3', reason: PHOTO_UNREADABLE_REASON },
    })
  })
  it('keeps picked order and splits good from skipped', () => {
    const plan = planImport([asset({ fileName: 'a.jpg' }), asset({ width: 0, fileName: 'bad.jpg' }), asset({ fileName: 'c.png', mimeType: 'image/png' })], 100)
    expect(plan.items.map((i) => i.label)).toEqual(['a.jpg', 'c.png'])
    expect(plan.skipped.map((s) => s.label)).toEqual(['bad.jpg'])
  })
  it('keeps at most 50 per pick', () => {
    const many = Array.from({ length: MAX_IMPORT_BATCH + 3 }, (_, i) => asset({ fileName: `p${i}.jpg` }))
    const plan = planImport(many, 1000)
    expect(plan.items).toHaveLength(MAX_IMPORT_BATCH)
    expect(plan.skipped).toHaveLength(3)
  })
  it('stops at the room left in the household', () => {
    const plan = planImport([asset({ fileName: 'a.jpg' }), asset({ fileName: 'b.jpg' }), asset({ fileName: 'c.jpg' })], 2)
    expect(plan.items).toHaveLength(2)
    expect(plan.skipped).toEqual([{ label: 'c.jpg', reason: expect.stringContaining(String(MAX_MEDIA_ITEMS)) }])
  })
  it('computes the room under the 20,000 cap', () => {
    expect(importRoom(0)).toBe(MAX_MEDIA_ITEMS)
    expect(importRoom(MAX_MEDIA_ITEMS - 1)).toBe(1)
    expect(importRoom(MAX_MEDIA_ITEMS + 5)).toBe(0)
  })
})

describe('pickerSelectionLimit', () => {
  it('offers at most 50, and at most the room left', () => {
    expect(pickerSelectionLimit(MAX_MEDIA_ITEMS)).toBe(50)
    expect(pickerSelectionLimit(50)).toBe(50)
    expect(pickerSelectionLimit(7)).toBe(7)
    expect(pickerSelectionLimit(1)).toBe(1)
  })
  it('is 0 when the household is full, so the picker is not opened', () => {
    expect(pickerSelectionLimit(0)).toBe(0)
    expect(pickerSelectionLimit(importRoom(MAX_MEDIA_ITEMS))).toBe(0)
    expect(pickerSelectionLimit(-3)).toBe(0)
  })
})

describe('messages', () => {
  it('labels progress and never runs past the total', () => {
    expect(importProgressLabel(0, 12)).toBe('Adding 1 of 12')
    expect(importProgressLabel(11, 12)).toBe('Adding 12 of 12')
    expect(importProgressLabel(12, 12)).toBe('Adding 12 of 12')
  })
  it('reports photos whose row could not be confirmed', () => {
    const r = importSummary({ imported: 2, uncertain: 1, total: 3, skipped: [], cancelled: false })!
    expect(r.message).toContain('1 photo could not be confirmed')
    expect(r.title).toBe('Some photos were not added')
  })
  it('says nothing after a clean import and summarises problems and cancels', () => {
    expect(importSummary({ uncertain: 0, imported: 3, total: 3, skipped: [], cancelled: false })).toBeNull()
    const partial = importSummary({ uncertain: 0, imported: 1, total: 3, skipped: [{ label: 'a', reason: 'Too big.' }], cancelled: false })!
    expect(partial.title).toBe('Some photos were not added')
    expect(partial.message).toContain('a: Too big.')
    expect(importSummary({ uncertain: 0, imported: 2, total: 9, skipped: [], cancelled: true })).toMatchObject({ title: 'Import cancelled' })
    const none = importSummary({ uncertain: 0, imported: 0, total: 1, skipped: [{ label: 'a', reason: 'x' }], cancelled: false })!
    expect(none.title).toBe('Nothing was added')
    const long = importSummary({ uncertain: 0, imported: 0, total: 8, skipped: Array.from({ length: 8 }, (_, i) => ({ label: `p${i}`, reason: 'x' })), cancelled: false })!
    expect(long.message).toContain('and 3 more.')
  })
})
