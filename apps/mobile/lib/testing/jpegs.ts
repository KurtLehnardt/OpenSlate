/**
 * Small pictures of 16 by 12 pixels, made up for the tests: a colour gradient, written by libjpeg. `TAGGED` is the same
 * picture with the Exif block of a camera: a maker, a model, a time and a place (51 degrees 30 minutes north, 0 degrees 7
 * minutes west).
 */
const TABLES_AND_PICTURE =
  '/9sAQwAUDg8SDw0UEhASFxUUGB4yIR4cHB49LC4kMklATEtHQEZFUFpzYlBVbVZFRmSIZW13e4GCgU5gjZeMfZZzfoF8/9sAQwEVFxceGh47ISE7fFNGU3x8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8/8AAEQgADAAQAwEiAAIRAQMRAf/EABUAAQEAAAAAAAAAAAAAAAAAAAUE/8QAGRAAAgMBAAAAAAAAAAAAAAAAAAMCBFFh/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAL/xAAZEQACAwEAAAAAAAAAAAAAAAAABAECAyH/2gAMAwEAAhEDEQA/ACU0eF6aPBBKYYIJTDBoxJCTVuH/2Q=='
const EXIF =
  '/+EBfEV4aWYAAElJKgAIAAAACQAPAQIACwAAAJQAAAAQAQIACgAAAIoAAAASAQMAAQAAAAEAAAAaAQUAAQAAAHoAAAAbAQUAAQAAAIIAAAAoAQMAAQAAAAIAAAATAgMAAQAAAAEAAABphwQAAQAAAKAAAAAliAQAAQAAAA4BAAAAAAAAOGMAAOgDAAA4YwAA6AMAAEV4YW1wbGUgMQBFeGFtcGxlQ2FtAAAHAACQBwAEAAAAMDIxMAOQAgAUAAAA+gAAAAGRBwAEAAAAAQIDAACgBwAEAAAAMDEwMAGgAwABAAAA//8AAAKgBAABAAAAEAAAAAOgBAABAAAADAAAAAAAAAAyMDI2OjEyOjI0IDE4OjAwOjAwAAQAAQACAAIAAABOAAAAAgAFAAMAAABcAQAAAwACAAIAAABXAAAABAAFAAMAAABEAQAAAAAAAAAAAAABAAAABwAAAAEAAAAAAAAAAQAAADMAAAABAAAAHgAAAAEAAAAAAAAAAQAAAA=='

const START = [0xff, 0xd8]
const of = (base64: string) => new Uint8Array(Buffer.from(base64, 'base64'))
export const joined = (...parts: ReadonlyArray<ArrayLike<number>>): Uint8Array => new Uint8Array(parts.flatMap((p) => Array.from(p)))
/** One block of a JPEG with this marker. */
export const block = (marker: number, content: string): Uint8Array =>
  joined([0xff, marker, (content.length + 2) >> 8, (content.length + 2) & 0xff], [...content].map((c) => c.charCodeAt(0)))
/** The picture with these blocks before it. */
export const pictureWith = (...blocks: readonly Uint8Array[]): Uint8Array => joined(START, ...blocks, of(TABLES_AND_PICTURE))

export const PLAIN = pictureWith()
export const EXIF_BLOCK = of(EXIF)
export const TAGGED = pictureWith(EXIF_BLOCK)

/** The same picture that says it has another size. Nobody could decode it, but its blocks are whole. */
export function sized(width: number, height: number, bytes: Uint8Array = PLAIN): Uint8Array {
  const out = Uint8Array.from(bytes)
  const frame = out.findIndex((b, i) => b === 0xff && out[i + 1] === 0xc0)
  out.set([height >> 8, height & 0xff, width >> 8, width & 0xff], frame + 5)
  return out
}
export const base64Of = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')
