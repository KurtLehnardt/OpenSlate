import { describe, it, expect } from 'vitest'
import { readJpegInfo } from '@/lib/ocr/jpeg-info'

/** Build a tiny JPEG header: SOI, optional EXIF APP1 with orientation, SOF0 with a size. */
function buildJpeg(opts: { orientation?: number; width: number; height: number; littleEndian?: boolean }): Uint8Array {
  const parts: number[] = [0xff, 0xd8]
  if (opts.orientation !== undefined) {
    const le = opts.littleEndian ?? false
    const u16 = (v: number) => (le ? [v & 0xff, v >> 8] : [v >> 8, v & 0xff])
    const u32 = (v: number) =>
      le ? [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff] : [(v >> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff]
    const tiff = [
      ...(le ? [0x49, 0x49] : [0x4d, 0x4d]),
      ...u16(0x002a),
      ...u32(8),
      ...u16(1), // one entry
      ...u16(0x0112),
      ...u16(3), // SHORT
      ...u32(1),
      ...u16(opts.orientation),
      0,
      0,
      ...u32(0), // no next IFD
    ]
    const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff]
    const len = exif.length + 2
    parts.push(0xff, 0xe1, len >> 8, len & 0xff, ...exif)
  }
  // SOF0: length 17, precision 8, height, width, 3 components
  parts.push(0xff, 0xc0, 0, 17, 8, opts.height >> 8, opts.height & 0xff, opts.width >> 8, opts.width & 0xff, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1)
  parts.push(0xff, 0xda)
  return new Uint8Array(parts)
}

describe('readJpegInfo', () => {
  it('reads orientation and stored size (big endian EXIF)', () => {
    expect(readJpegInfo(buildJpeg({ orientation: 6, width: 4032, height: 3024 }))).toEqual({
      orientation: 6,
      width: 4032,
      height: 3024,
    })
  })

  it('reads little endian EXIF', () => {
    expect(readJpegInfo(buildJpeg({ orientation: 8, width: 800, height: 600, littleEndian: true }))?.orientation).toBe(8)
  })

  it('returns no orientation when there is no EXIF', () => {
    const info = readJpegInfo(buildJpeg({ width: 640, height: 480 }))
    expect(info?.orientation).toBeUndefined()
    expect(info?.width).toBe(640)
    expect(info?.height).toBe(480)
  })

  it('ignores out of range orientation values', () => {
    expect(readJpegInfo(buildJpeg({ orientation: 9, width: 10, height: 10 }))?.orientation).toBeUndefined()
  })

  it('returns null for non JPEG data', () => {
    expect(readJpegInfo(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull()
    expect(readJpegInfo(new Uint8Array([]))).toBeNull()
  })

  it('survives a truncated file', () => {
    const full = buildJpeg({ orientation: 6, width: 100, height: 50 })
    expect(() => readJpegInfo(full.slice(0, 12))).not.toThrow()
    expect(() => readJpegInfo(full.slice(0, 3))).not.toThrow()
  })

  it('accepts an ArrayBuffer', () => {
    const bytes = buildJpeg({ orientation: 3, width: 10, height: 20 })
    expect(readJpegInfo(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))?.orientation).toBe(3)
  })
})
