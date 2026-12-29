/**
 * Whether anything follows the picture inside the picture data of a JPEG.
 *
 * The data of a picture has no length of its own: it ends with the last square of 8 by 8 pixels, and a decoder stops there
 * and passes over what stands between it and the next marker. Nobody would see such bytes on the sheet, so they must not
 * go out. Only reading the codes shows where the picture ends (ITU-T T.81, annex F.2). No pixel is worked out.
 *
 * This is for pictures whose data comes in one go (SOF0 and SOF1), which is what the device writes.
 */

/** A marker block of the file. `end` of a scan is where its data ends. */
export interface Block {
  marker: number
  start: number
  end: number
}

interface Component {
  h: number
  v: number
}

/** For each 16 bits that can come next: the length of the code times 256, plus its value. 0: no code begins like this. */
type Codes = Uint16Array

/** Adds the tables of a DHT block to `tables`, by class and number. */
function addCodes(bytes: Uint8Array, { start, end }: Block, tables: Map<number, Codes>): void {
  let at = start + 4
  while (at < end) {
    const id = bytes[at]
    const codes = new Uint16Array(65536)
    let value = at + 17
    let next = 0
    for (let length = 1; length <= 16; length++) {
      const width = 1 << (16 - length)
      for (let i = 0; i < bytes[at + length]; i++) {
        codes.fill((length << 8) | bytes[value++], next, next + width)
        next += width
      }
    }
    tables.set(id, codes)
    at = value
  }
}

interface Part {
  dc: Codes
  ac: Codes
  /** Squares of this colour one after the other. */
  squares: number
}

/** One scan: `units` groups of squares, with a restart marker after every `interval` of them. */
function scanEnds(bytes: Uint8Array, from: number, end: number, parts: readonly Part[], units: number, interval: number): boolean {
  let at = from
  /** The next `count` bits are the last ones of `bits`, and `made` of them are not in the file. */
  let bits = 0
  let count = 0
  let made = 0
  const fill = () => {
    while (count <= 24) {
      const byte = at < end ? bytes[at] : -1
      if (byte < 0 || (byte === 0xff && bytes[at + 1] !== 0)) {
        bits = (bits << 8) | 0xff
        made += 8
      } else {
        bits = (bits << 8) | byte
        at += byte === 0xff ? 2 : 1
      }
      count += 8
    }
  }
  /** Reads one square: 1 when it was there, 0 when the data ended before, -1 when these are no codes. */
  const square = (dc: Codes, ac: Codes): number => {
    for (let k = 0; k < 64; ) {
      if (count < 16) fill()
      const code = (k === 0 ? dc : ac)[(bits >>> (count - 16)) & 0xffff]
      const length = code >> 8
      // The data ends with less than 8 bits that are filled up.
      if (code === 0 || length > count - made) return count - made < 8 ? 0 : -1
      count -= length
      const size = code & 15
      if (count < size) fill()
      count -= size
      if (count < made) return 0
      if (k === 0) k = 1
      else if (size > 0) k += ((code >> 4) & 15) + 1
      else if ((code & 0xf0) === 0xf0) k += 16
      else return 1
      if (k > 64) return -1
    }
    return 1
  }
  for (let done = 0; done < units; ) {
    const stop = interval > 0 ? Math.min(units, done + interval) : units
    let there = 1
    for (; done < stop && there === 1; done++) {
      for (const { dc, ac, squares } of parts) for (let i = 0; i < squares && there === 1; i++) there = square(dc, ac)
    }
    if (there < 0) return false
    // A whole byte is left, or more.
    if (count - made >= 8) return false
    done = stop
    bits = count = made = 0
    if (done === units) break
    // A restart marker, or a file that ends too early: then nothing follows either.
    if (at < end && bytes[at] === 0xff && bytes[at + 1] >= 0xd0 && bytes[at + 1] <= 0xd7) at += 2
    else break
  }
  return at === end
}

/** True when the data of each scan ends with the picture. `blocks` are whole, and there is one frame. */
export function endsWithPicture(bytes: Uint8Array, blocks: readonly Block[], width: number, height: number): boolean {
  const colours = new Map<number, Component>()
  const tables = new Map<number, Codes>()
  let interval = 0
  let most = { h: 1, v: 1 }
  for (const block of blocks) {
    const at = block.start + 4
    if (block.marker === 0xc4) addCodes(bytes, block, tables)
    else if (block.marker === 0xdd) interval = (bytes[at] << 8) | bytes[at + 1]
    else if (block.marker === 0xc0 || block.marker === 0xc1) {
      for (let i = 0; i < bytes[at + 5]; i++) colours.set(bytes[at + 6 + 3 * i], { h: bytes[at + 7 + 3 * i] >> 4, v: bytes[at + 7 + 3 * i] & 15 })
      most = { h: Math.max(...[...colours.values()].map((c) => c.h)), v: Math.max(...[...colours.values()].map((c) => c.v)) }
    } else if (block.marker === 0xda) {
      const parts: Part[] = []
      let units = Math.ceil(width / (8 * most.h)) * Math.ceil(height / (8 * most.v))
      const n = bytes[at]
      for (let i = 0; i < n; i++) {
        const colour = colours.get(bytes[at + 1 + 2 * i])
        const ids = bytes[at + 2 + 2 * i]
        const dc = tables.get(ids >> 4)
        const ac = tables.get(0x10 | (ids & 15))
        if (!colour || !dc || !ac || colour.h === 0 || colour.v === 0) return false
        // A scan of one colour has just the squares that the picture covers.
        if (n === 1) units = Math.ceil(Math.ceil((width * colour.h) / most.h) / 8) * Math.ceil(Math.ceil((height * colour.v) / most.v) / 8)
        parts.push({ dc, ac, squares: n === 1 ? 1 : colour.h * colour.v })
      }
      if (n === 0 || !scanEnds(bytes, at + 1 + 2 * n + 3, block.end, parts, units, interval)) return false
    }
  }
  return true
}
