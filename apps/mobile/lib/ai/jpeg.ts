/**
 * What is inside a JPEG file, byte by byte. A photo that is sent holds the picture and nothing else.
 *
 * The device draws the picture again and writes a new JPEG, so the place, the time and the camera of the original are
 * gone already. But iOS adds blocks of its own to each JPEG it writes, and nothing says that a later version will not add
 * more. So `withoutMetadata` leaves out every block that a picture does not need, and `plainJpegSize` is the check
 * right before a photo is sent: a file with any other block in it has no size, and is not sent.
 *
 * The form of the file is ITU-T T.81, annex B: https://www.w3.org/Graphics/JPEG/itu-t81.pdf
 */

const EOI = 0xd9
const SOS = 0xda
const APP0 = 0xe0
const APP14 = 0xee
/** Tables that a picture needs: Huffman (C4), arithmetic (CC), quantization (DB), number of lines (DC) and restart interval (DD). */
const TABLES = [0xc4, 0xcc, 0xdb, 0xdc, 0xdd]
/** Start of a frame: C0 to CF without C4, C8 and CC. It has the size of the picture. */
const isFrame = (marker: number) => marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
/** Inside the picture data, FF 00 stands for the byte FF, and FF D0 to FF D7 are restarts. */
const isPictureData = (marker: number) => marker === 0 || (marker >= 0xd0 && marker <= 0xd7)

export interface PixelSize {
  width: number
  height: number
}

interface Block {
  marker: number
  start: number
  end: number
}

interface Jpeg extends PixelSize {
  /** From the first block after the start of the file to the last one before its end. */
  blocks: Block[]
  /** Where the file ends. Phones put more behind it, such as a second picture or a short film. */
  end: number
}

const startsWith = (bytes: Uint8Array, at: number, text: string) => [...text].every((c, i) => bytes[at + i] === c.charCodeAt(0))

/** The blocks of a JPEG, or null when the bytes are not one whole JPEG. */
function read(bytes: Uint8Array): Jpeg | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  const blocks: Block[] = []
  let size: PixelSize | null = null
  let at = 2
  for (;;) {
    const start = at
    if (bytes[at] !== 0xff) return null
    // Any number of FF may stand before a marker.
    while (bytes[at] === 0xff) at++
    const marker = bytes[at++]
    if (marker === EOI) return size && blocks.some((b) => b.marker === SOS) ? { ...size, blocks, end: at } : null
    if (marker === undefined || marker < 0xc0 || isPictureData(marker)) return null
    const length = (bytes[at] << 8) | bytes[at + 1]
    if (!(length >= 2) || at + length > bytes.length) return null
    if (isFrame(marker)) {
      // A second frame would be a second picture.
      if (size || length < 8) return null
      size = { height: (bytes[at + 3] << 8) | bytes[at + 4], width: (bytes[at + 5] << 8) | bytes[at + 6] }
    }
    at += length
    if (marker === SOS) {
      for (;;) {
        at = bytes.indexOf(0xff, at)
        if (at < 0) return null
        if (!isPictureData(bytes[at + 1])) break
        at += 2
      }
    }
    blocks.push({ marker, start, end: at })
  }
}

/** Whether the picture needs this block. What is not named here is left out: Exif, GPS, XMP, IPTC, colour profiles, comments. */
function isNeeded(bytes: Uint8Array, { marker, start, end }: Block): boolean {
  if (isFrame(marker) || marker === SOS || TABLES.includes(marker)) return true
  // The version and the density of the pixels, without the small picture that can follow them.
  if (marker === APP0) return end - start === 18 && startsWith(bytes, start + 4, 'JFIF\0')
  // How the colours are stored.
  if (marker === APP14) return end - start === 16 && startsWith(bytes, start + 4, 'Adobe')
  return false
}

/** The same picture without anything else in the file, or null when the bytes are not one whole JPEG. */
export function withoutMetadata(bytes: Uint8Array): Uint8Array | null {
  const jpeg = read(bytes)
  if (!jpeg) return null
  const kept = jpeg.blocks.filter((b) => isNeeded(bytes, b))
  const out = new Uint8Array(4 + kept.reduce((n, b) => n + b.end - b.start, 0))
  out.set([0xff, 0xd8])
  let at = 2
  for (const { start, end } of kept) {
    out.set(bytes.subarray(start, end), at)
    at += end - start
  }
  out.set([0xff, EOI], at)
  return out
}

/** The size of the picture in pixels, or null when the file is not a JPEG or has anything in it besides the picture. */
export function plainJpegSize(bytes: Uint8Array): PixelSize | null {
  const jpeg = read(bytes)
  if (!jpeg || jpeg.end !== bytes.length || !jpeg.blocks.every((b) => isNeeded(bytes, b))) return null
  return { width: jpeg.width, height: jpeg.height }
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const VALUES = new Uint8Array(128)
for (let i = 0; i < BASE64.length; i++) VALUES[BASE64.charCodeAt(i)] = i

/** The bytes of a base64 text, or null when it is not one. */
export function bytesOfBase64(text: string): Uint8Array | null {
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return null
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0
  const bytes = new Uint8Array((text.length / 4) * 3 - padding)
  for (let i = 0, at = 0; i < text.length; i += 4) {
    // The value of "=" is 0, and a byte that is over the end of the array is not written.
    const n = (VALUES[text.charCodeAt(i)] << 18) | (VALUES[text.charCodeAt(i + 1)] << 12) | (VALUES[text.charCodeAt(i + 2)] << 6) | VALUES[text.charCodeAt(i + 3)]
    bytes[at++] = n >> 16
    bytes[at++] = (n >> 8) & 0xff
    bytes[at++] = n & 0xff
  }
  return bytes
}
