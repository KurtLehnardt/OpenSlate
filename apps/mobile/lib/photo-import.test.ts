import { describe, expect, it } from 'vitest'
import {
  MAX_IMPORT_BATCH,
  MAX_PHOTO_SIDE,
  PHOTO_TOO_LARGE_REASON,
  PHOTO_TYPE_REASON,
  PHOTO_UNREADABLE_REASON,
  checkPickedPhoto,
  downscaleDecision,
  importProgressLabel,
  importRoom,
  importSummary,
  permissionAction,
  photoExtensionOf,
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

describe('downscaleDecision', () => {
  it('keeps photos up to 4096 on the longest side', () => {
    expect(downscaleDecision(4096, 3072)).toEqual({ action: 'keep' })
    expect(downscaleDecision(100, MAX_PHOTO_SIDE)).toEqual({ action: 'keep' })
  })
  it('rejects bigger photos with a clear reason', () => {
    expect(downscaleDecision(4097, 100)).toEqual({ action: 'reject', reason: PHOTO_TOO_LARGE_REASON })
    expect(downscaleDecision(8064, 6048)).toEqual({ action: 'reject', reason: PHOTO_TOO_LARGE_REASON })
    expect(PHOTO_TOO_LARGE_REASON).toContain('4096')
  })
  it('rejects a missing or nonsense size', () => {
    for (const [w, h] of [[0, 0], [null, 10], [10, undefined], [NaN, 5], [-1, 5]] as const) {
      expect(downscaleDecision(w, h)).toEqual({ action: 'reject', reason: PHOTO_UNREADABLE_REASON })
    }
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
  it('skips videos, unknown types and oversize photos with a reason', () => {
    expect(checkPickedPhoto(asset({ type: 'video' }), 0)).toMatchObject({ ok: false })
    expect(checkPickedPhoto(asset({ fileName: 'a.bmp', mimeType: 'image/bmp', uri: 'file:///a.bmp' }), 0)).toEqual({
      ok: false,
      skipped: { label: 'a.bmp', reason: PHOTO_TYPE_REASON },
    })
    expect(checkPickedPhoto(asset({ width: 9000, height: 6000, fileName: null }), 2)).toEqual({
      ok: false,
      skipped: { label: 'Photo 3', reason: PHOTO_TOO_LARGE_REASON },
    })
  })
  it('keeps picked order and splits good from skipped', () => {
    const plan = planImport([asset({ fileName: 'a.jpg' }), asset({ width: 5000, fileName: 'big.jpg' }), asset({ fileName: 'c.png', mimeType: 'image/png' })], 100)
    expect(plan.items.map((i) => i.label)).toEqual(['a.jpg', 'c.png'])
    expect(plan.skipped.map((s) => s.label)).toEqual(['big.jpg'])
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

describe('messages', () => {
  it('labels progress and never runs past the total', () => {
    expect(importProgressLabel(0, 12)).toBe('Adding 1 of 12')
    expect(importProgressLabel(11, 12)).toBe('Adding 12 of 12')
    expect(importProgressLabel(12, 12)).toBe('Adding 12 of 12')
  })
  it('says nothing after a clean import and summarises problems and cancels', () => {
    expect(importSummary({ imported: 3, total: 3, skipped: [], cancelled: false })).toBeNull()
    const partial = importSummary({ imported: 1, total: 3, skipped: [{ label: 'a', reason: 'Too big.' }], cancelled: false })!
    expect(partial.title).toBe('Some photos were not added')
    expect(partial.message).toContain('a: Too big.')
    expect(importSummary({ imported: 2, total: 9, skipped: [], cancelled: true })).toMatchObject({ title: 'Import cancelled' })
    const none = importSummary({ imported: 0, total: 1, skipped: [{ label: 'a', reason: 'x' }], cancelled: false })!
    expect(none.title).toBe('Nothing was added')
    const long = importSummary({ imported: 0, total: 8, skipped: Array.from({ length: 8 }, (_, i) => ({ label: `p${i}`, reason: 'x' })), cancelled: false })!
    expect(long.message).toContain('and 3 more.')
  })
  it('only sends a refused permission to Settings', () => {
    expect(permissionAction({ status: 'denied', canAskAgain: false })).toBe('settings')
    expect(permissionAction({ status: 'denied', canAskAgain: true })).toBe('launch')
    expect(permissionAction({ status: 'undetermined', canAskAgain: true })).toBe('launch')
    expect(permissionAction({ status: 'granted', granted: true })).toBe('launch')
  })
})
