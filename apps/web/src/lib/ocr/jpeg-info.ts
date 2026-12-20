/**
 * Minimal JPEG header reader: EXIF orientation and the stored pixel size.
 *
 * Pure (bytes in, numbers out) so it can be unit tested without a browser. Only
 * the first few hundred KB of the file are needed; callers pass that slice.
 */

export interface JpegInfo {
  /** EXIF orientation 1..8, undefined when the file carries none. */
  orientation?: number
  /** Pixel size as stored in the file (before any EXIF rotation). */
  width?: number
  height?: number
}

/** How many leading bytes of the file are enough to find EXIF and the frame header. */
export const JPEG_HEADER_BYTES = 512 * 1024

export function readJpegInfo(input: ArrayBuffer | Uint8Array): JpegInfo | null {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const info: JpegInfo = {}
  let offset = 2

  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++
      continue
    }
    let marker = bytes[offset + 1]
    // Skip fill bytes (0xFF 0xFF ...).
    while (marker === 0xff && offset + 2 < bytes.length) {
      offset++
      marker = bytes[offset + 1]
    }
    offset += 2

    // Standalone markers have no length.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (marker === 0xd9 || marker === 0xda) break // end of image / start of scan

    if (offset + 2 > bytes.length) break
    const length = view.getUint16(offset, false)
    if (length < 2) break
    const segmentStart = offset + 2
    const segmentEnd = offset + length

    if (marker === 0xe1 && info.orientation === undefined) {
      info.orientation = readExifOrientation(view, segmentStart, Math.min(segmentEnd, bytes.length))
    }

    const isFrame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    if (isFrame && segmentStart + 5 <= bytes.length) {
      info.height = view.getUint16(segmentStart + 1, false)
      info.width = view.getUint16(segmentStart + 3, false)
      break
    }

    offset = segmentEnd
  }
  return info
}

function readExifOrientation(view: DataView, start: number, end: number): number | undefined {
  // "Exif\0\0"
  if (end - start < 14) return undefined
  if (view.getUint32(start, false) !== 0x45786966 || view.getUint16(start + 4, false) !== 0) return undefined

  const tiff = start + 6
  const byteOrder = view.getUint16(tiff, false)
  const little = byteOrder === 0x4949
  if (!little && byteOrder !== 0x4d4d) return undefined
  if (view.getUint16(tiff + 2, little) !== 0x002a) return undefined

  const ifd0 = tiff + view.getUint32(tiff + 4, little)
  if (ifd0 + 2 > end) return undefined
  const entries = view.getUint16(ifd0, little)
  for (let i = 0; i < entries; i++) {
    const entry = ifd0 + 2 + i * 12
    if (entry + 12 > end) return undefined
    if (view.getUint16(entry, little) === 0x0112) {
      const value = view.getUint16(entry + 8, little)
      return value >= 1 && value <= 8 ? value : undefined
    }
  }
  return undefined
}
