import { describe, expect, it } from 'vitest'
import { bytesOfBase64, plainJpegSize, withoutMetadata } from './jpeg'
import { EXIF_BLOCK, PLAIN, TAGGED, base64Of, block, joined, pictureWith, sized } from '../testing/jpegs'

/** The picture with 7 more bytes in this block. */
function longer(marker: number): Uint8Array {
  const at = PLAIN.findIndex((b, i) => b === 0xff && PLAIN[i + 1] === marker)
  const length = PLAIN[at + 3]
  return joined(PLAIN.subarray(0, at + 3), [length + 7], PLAIN.subarray(at + 4, at + 2 + length), [...'PRIVATE'].map((c) => c.charCodeAt(0)), PLAIN.subarray(at + 2 + length))
}
/** The picture with another marker for this block. */
function changed(marker: number, to: number): Uint8Array {
  const at = PLAIN.findIndex((b, i) => b === 0xff && PLAIN[i + 1] === marker)
  return PLAIN.map((b, i) => (i === at + 1 ? to : b))
}
const words = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1')
const JFIF = block(0xe0, 'JFIF\0\x01\x01\0\0\x01\0\x01\0\0')
const ADOBE = block(0xee, 'Adobe\0\x64\0\0\0\0\x01')

/** Everything a camera, a phone or a program puts into a file besides the picture. */
const MORE: Record<string, Uint8Array> = {
  'Exif with the place, the time and the camera': EXIF_BLOCK,
  XMP: block(0xe1, 'http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>PRIVATE</x:xmpmeta>'),
  'IPTC, which can hold names and places': block(0xed, 'Photoshop 3.0\x008BIM\x04\x04PRIVATE'),
  'a colour profile': block(0xe2, 'ICC_PROFILE\0\x01\x01PRIVATE'),
  'the list of more pictures in the file': block(0xe2, 'MPF\0PRIVATE'),
  'a comment': block(0xfe, 'PRIVATE'),
  'a block of a maker': block(0xe7, 'PRIVATE'),
  'a small picture in the first block': block(0xe0, 'JFIF\0\x01\x01\0\0\x01\0\x01\x01\x01PRI'),
  'an extension of the first block': block(0xe0, 'JFXX\0\x10PRIVATE'),
  'something that calls itself Adobe': block(0xee, 'Adobe PRIVATE'),
}

describe('the test pictures', () => {
  it('really have what must not be sent', () => {
    expect(words(TAGGED)).toContain('ExampleCam')
    expect(words(TAGGED)).toContain('2026:12:24 18:00:00')
    expect(plainJpegSize(PLAIN)).toEqual({ width: 16, height: 12 })
  })
})

describe('withoutMetadata', () => {
  it.each(Object.entries(MORE))('takes out %s and leaves the picture as it was', (_name, more) => {
    const file = pictureWith(JFIF, more)
    expect(plainJpegSize(file)).toBeNull()
    const plain = withoutMetadata(file)!
    expect(plain).toEqual(pictureWith(JFIF))
    expect(plainJpegSize(plain)).toEqual({ width: 16, height: 12 })
  })

  it('takes out several, in whatever order, and what stands between the tables', () => {
    const [first, second, ...rest] = Object.values(MORE)
    const tables = PLAIN.subarray(2)
    const table = tables.subarray(0, 2 + ((tables[2] << 8) | tables[3]))
    const file = joined([0xff, 0xd8], first, table, second, ...rest, tables.subarray(table.length))
    expect(withoutMetadata(file)).toEqual(PLAIN)
  })

  it('takes out what follows the picture, such as a second one with its own place', () => {
    const file = joined(PLAIN, TAGGED)
    expect(plainJpegSize(file)).toBeNull()
    expect(withoutMetadata(file)).toEqual(PLAIN)
  })

  it('keeps what a picture needs', () => {
    const file = pictureWith(JFIF, ADOBE)
    expect(withoutMetadata(file)).toEqual(file)
    expect(withoutMetadata(PLAIN)).toEqual(PLAIN)
  })

  it('reads a progressive picture, which has its data in several parts', () => {
    const progressive = bytesOfBase64(PROGRESSIVE)!
    expect(plainJpegSize(progressive)).toEqual({ width: 16, height: 12 })
    expect(withoutMetadata(joined(progressive.subarray(0, 2), EXIF_BLOCK, progressive.subarray(2)))).toEqual(progressive)
  })

  it.each<[string, Uint8Array]>([
    ['a restart interval with more than its number', block(0xdd, '\0\0PRIVATE')],
    ['a number of lines with more than its number', block(0xdc, '\0\x0cPRIVATE')],
    ['the settings of a coder that no phone uses', block(0xcc, '\0\0')],
    ['a table of codes that is text', block(0xc4, 'PRIVATE')],
    ['a table of codes with text after it', block(0xc4, `\x03\x01${'\0'.repeat(15)}\x05PRIVATE`)],
    ['a table of codes and the beginning of another one', block(0xc4, `\x03\x01${'\0'.repeat(15)}\x05\x03at home`)],
    ['a table of steps with text after it', block(0xdb, `\x03${'\x01'.repeat(64)}PRIVATE`)],
  ])('takes out %s', (_name, more) => {
    const file = pictureWith(more)
    expect(plainJpegSize(file)).toBeNull()
    expect(withoutMetadata(file)).toEqual(PLAIN)
  })

  it('keeps a restart interval and tables that are whole', () => {
    const file = pictureWith(block(0xdd, '\0\0'), block(0xc4, `\x03\x01${'\0'.repeat(15)}\x05\x13\x01${'\0'.repeat(15)}\x05`), block(0xdb, `\x03${'\x01'.repeat(64)}`))
    expect(withoutMetadata(file)).toEqual(file)
    expect(plainJpegSize(file)).toEqual({ width: 16, height: 12 })
  })

  it.each<[string, Uint8Array]>([
    ['words in the block of the size', longer(0xc0)],
    ['words in the block before the pixels', longer(0xda)],
    ['a coder that no phone uses', changed(0xc0, 0xc9)],
  ])('gives no size right before the request for %s', (_name, file) => {
    expect(plainJpegSize(file)).toBeNull()
  })

  it.each<[string, Uint8Array]>([
    ['words after the last pixel', joined(PLAIN.subarray(0, -2), [...'PRIVATE'].map((c) => c.charCodeAt(0)), [0xff, 0xd9])],
    ['one byte after the last pixel', joined(PLAIN.subarray(0, -2), [0], [0xff, 0xd9])],
    ['a part of a picture after the last one', joined(PLAIN.subarray(0, -2), [0xff, 0xd0, 0x41, 0x42], [0xff, 0xd9])],
    ['words in the block of the size', longer(0xc0)],
    ['words in the block before the pixels', longer(0xda)],
    ['a coder that no phone uses', changed(0xc0, 0xc9)],
  ])('gives nothing for %s, which nobody would see', (_name, file) => {
    expect(withoutMetadata(file)).toBeNull()
  })

  it.each<[string, Uint8Array]>([
    ['nothing', new Uint8Array()],
    ['a PNG', new Uint8Array([0x89, 0x50, 0x4e, 0x47])],
    ['only the start', new Uint8Array([0xff, 0xd8])],
    ['a start and an end without a picture', new Uint8Array([0xff, 0xd8, 0xff, 0xd9])],
    ['a file that was cut off', PLAIN.subarray(0, PLAIN.length - 2)],
    ['a file that was cut off in a table', PLAIN.subarray(0, 40)],
    ['a block that says it is longer than the file', joined([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff], PLAIN.subarray(2))],
    ['words between the blocks', joined([0xff, 0xd8], [0x41], PLAIN.subarray(2))],
  ])('gives nothing for %s', (_name, bytes) => {
    expect(withoutMetadata(bytes)).toBeNull()
    expect(plainJpegSize(bytes)).toBeNull()
  })
})

describe('bytesOfBase64', () => {
  it('gives the same bytes as Node', () => {
    for (const bytes of [PLAIN, TAGGED, sized(1568, 1176), PLAIN.subarray(0, 7), PLAIN.subarray(0, 8), PLAIN.subarray(0, 9)]) {
      expect(bytesOfBase64(base64Of(bytes))).toEqual(Uint8Array.from(bytes))
    }
  })
  it.each(['', '====', 'AAA', 'AA=A', 'AAAA AAAA', 'AAA"', 'data:image/jpeg;base64,AAAA'])('gives nothing for %j', (text) => {
    expect(bytesOfBase64(text)).toBeNull()
  })
})

const PROGRESSIVE =
  '/9j/2wBDABQODxIPDRQSEBIXFRQYHjIhHhwcHj0sLiQySUBMS0dARkVQWnNiUFVtVkVGZIhlbXd7gYKBTmCNl4x9lnN+gXz/2wBDARUXFx4aHjshITt8U0ZTfHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHz/wgARCAAMABADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAABAP/xAAVAQEBAAAAAAAAAAAAAAAAAAAAAv/aAAwDAQACEAMQAAABJdCE/wD/xAAWEAEBAQAAAAAAAAAAAAAAAAABAAL/2gAIAQEAAQUCMRiCC//EABYRAQEBAAAAAAAAAAAAAAAAAAMAAf/aAAgBAwEBPwEV2//EABYRAAMAAAAAAAAAAAAAAAAAAAACA//aAAgBAgEBPwFqH//EABQQAQAAAAAAAAAAAAAAAAAAACD/2gAIAQEABj8CH//EABYQAQEBAAAAAAAAAAAAAAAAAAABEP/aAAgBAQABPyHPmm//2gAMAwEAAgADAAAAEHf/xAAVEQEBAAAAAAAAAAAAAAAAAAAAIf/aAAgBAwEBPxCR/8QAFREBAQAAAAAAAAAAAAAAAAAAAAH/2gAIAQIBAT8Qo//EABYQAQEBAAAAAAAAAAAAAAAAAABRYf/aAAgBAQABPxDBghQv/9k='
