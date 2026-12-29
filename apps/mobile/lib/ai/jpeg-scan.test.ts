/** Where the picture ends in the data of a JPEG, for the ways in which that data can be written. */
import { describe, expect, it } from 'vitest'
import { plainJpegSize, withoutMetadata } from './jpeg'
import { joined } from '../testing/jpegs'

const of = (base64: string) => new Uint8Array(Buffer.from(base64, 'base64'))
/** 40 by 40 pixels, a coloured square, made for this test. The colours have half the size, so the last column and row are not full. */
const RESTARTS = of(
  '/9j/4AAQSkZJRgABAQAASABIAAD/2wBDAAYGBgYGBgoGBgoOCgoKDhIODg4OEhcSEhISEhccFxcXFxcXHBwcHBwcHBwiIiIiIiInJycnJywsLCwsLCwsLCz/2wBDAQcHBwsKCxMKChMuHxofLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi7/wAARCAAoACgDASIAAhEBAxEB/8QAGwAAAgMAAwAAAAAAAAAAAAAAAAUEBgcCAwj/xAAfEAACAgMAAwEBAAAAAAAAAAAAAwRhAQIRBRIhMfD/xAAYAQADAQEAAAAAAAAAAAAAAAAEBgcFAv/EACMRAAEEAgEDBQAAAAAAAAAAAAEAAgMEBREhIjFRBhJhwdH/3QAEAAH/2gAMAwEAAhEDEQA/APOaolDNUShmqJRZI3iVbaa7Z73OMZ/vgdUrT3XOZB3HyuaWQDdbK//QxpUShmqJQ8Z47RPr69z3v6SVRKBMiJKsroJe4/Np2xt8OAIK/9GgKiUBZVRKAW3W+VZobvSv/9LPlRKLRF1TqvXXOfuMYx+ZOKolDNUSjMo+oJaDnPhAO/O/ohJ9OyHa2V//04LUrb6en3neneqJQyVEoZqiUKOUy77c7rEmgT47cDSIxtsNAAK//9SYqJQFlVEoCbut8p4hu9K//9WUqJQ0VEoAJzLI5SvHyu4X/9a4qiUM1RKACTyyOWFj5XcL/9fV1RKAAIw6R21owyu9q//Z'
)
/** The same with its three colours one after the other, each with tables of its own. */
const APART = of(
  '/9j/4AAQSkZJRgABAQAASABIAAD/2wBDAAYGBgYGBgoGBgoOCgoKDhIODg4OEhcSEhISEhccFxcXFxcXHBwcHBwcHBwiIiIiIiInJycnJywsLCwsLCwsLCz/2wBDAQcHBwsKCxMKChMuHxofLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi7/wAARCAAoACgDASIAAhEBAxEB/8QAGAABAQEBAQAAAAAAAAAAAAAABQYEAwj/xAAfEAABBAIDAQEAAAAAAAAAAAADAAEEYQIRBRIhMfD/2gAIAQEAAD8A85iiUkxRKSgolJMUSkmKJSmBRKVJG4kWWGOT727M/wC8WwnHYB69dvvf1aRRKSYolKYFEpVEXEOI8cXf1mZvjrWUIy9Onut7XcUSkmKJSmBRKSYolJMUSkmKJSTFEpTAolJQUSkmKJSTFEpJiiUv/8QAFgEBAQEAAAAAAAAAAAAAAAAABQQC/8QAIREAAQQBBAMBAAAAAAAAAAAAAgABAwQRBSExUQZhwdH/2gAIAQIRAD8AuqVp7pEEHLe0NqLSVZSgl5b8yhit7pGj5BLQIjhZnz3n47ITVNXO3OViTDO/XGzYQpW91qWQkbLISgKQsr//xAAWAQEBAQAAAAAAAAAAAAAAAAAGCAL/xAAdEQABBAMBAQAAAAAAAAAAAAABAAIDBAURISIS/9oACAEDEQA/AM0sgG62U4xt8OAIKYQ3fKmmnZDtbKcY22GgAFMIbvlTnj5XcTfHyu4l0Mrvlf/Z'
)
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0))
/** Every place where a part of the data ends: at a restart, at the next block and at the end of the file. */
function ends(file: Uint8Array): number[] {
  const out: number[] = []
  let inData = false
  for (let at = 2; at < file.length - 1; at++) {
    if (file[at] !== 0xff) continue
    const marker = file[at + 1]
    if (marker === 0) continue
    if (inData) out.push(at)
    if (marker < 0xd0 || marker > 0xd7) {
      inData = marker === 0xda
      if (marker !== 0xd9) at += 1 + ((file[at + 2] << 8) | file[at + 3])
    }
  }
  return out
}
const put = (file: Uint8Array, at: number, more: readonly number[]) => joined(file.subarray(0, at), more, file.subarray(at))

describe.each<[string, Uint8Array, number]>([
  ['with a restart after each group of squares', RESTARTS, 9],
  ['with its colours one after the other', APART, 3],
])('a picture %s', (_name, file, parts) => {
  it('is whole and stays as it is', () => {
    expect(ends(file)).toHaveLength(parts)
    expect(withoutMetadata(file)).toEqual(file)
    expect(plainJpegSize(file)).toEqual({ width: 40, height: 40 })
  })

  it('is refused with anything after any part of its data', () => {
    for (const at of ends(file)) {
      for (const more of [[0], [0x41], [0xff, 0], ascii('51.5007 N')]) expect(withoutMetadata(put(file, at, more)), `${at}: ${more.join()}`).toBeNull()
    }
  })

  it('is refused with one more part, or when a part is there twice', () => {
    const [first, second] = [0, ...ends(file)].slice(-2)
    const last = file.subarray(first, second)
    expect(withoutMetadata(put(file, second, [0xff, 0xd0, ...last.subarray(2)]))).toBeNull()
  })

  it('that lacks its last bytes hides nothing: what is missing is seen as grey', () => {
    const at = ends(file).at(-1)!
    expect(withoutMetadata(joined(file.subarray(0, at - 4), file.subarray(at)))).not.toBeNull()
  })
})

describe('a scan that nothing can read', () => {
  const change = (marker: number, offset: number, value: number) => {
    const at = RESTARTS.findIndex((b, i) => b === 0xff && RESTARTS[i + 1] === marker)
    return RESTARTS.map((b, i) => (i === at + 2 + offset ? value : b))
  }
  it.each<[string, Uint8Array]>([
    ['its colour is not in the picture', change(0xda, 3, 9)],
    ['its table is not there', change(0xda, 4, 0x33)],
    ['a colour has no size', change(0xc0, 9, 0)],
    ['the picture has no height', change(0xc0, 4, 0)],
  ])('is refused: %s', (_name, file) => {
    expect(withoutMetadata(file)).toBeNull()
  })
})
