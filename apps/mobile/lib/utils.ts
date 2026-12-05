// Installs crypto.getRandomValues on React Native (backed by the OS CSPRNG).
// Must run before generateId is first called; importing it here guarantees that.
import 'react-native-get-random-values'

interface RandomSource {
  getRandomValues<T extends ArrayBufferView>(array: T): T
}

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'))

/** RFC 4122 version-4 uuid from a cryptographically strong source. */
export function generateId(): string {
  const source = (globalThis as { crypto?: RandomSource }).crypto
  if (!source?.getRandomValues) {
    throw new Error('crypto.getRandomValues is unavailable; refusing to generate a weak id')
  }
  const b = source.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40 // version 4
  b[8] = (b[8] & 0x3f) | 0x80 // variant 10xx
  return (
    HEX[b[0]] + HEX[b[1]] + HEX[b[2]] + HEX[b[3]] + '-' +
    HEX[b[4]] + HEX[b[5]] + '-' +
    HEX[b[6]] + HEX[b[7]] + '-' +
    HEX[b[8]] + HEX[b[9]] + '-' +
    HEX[b[10]] + HEX[b[11]] + HEX[b[12]] + HEX[b[13]] + HEX[b[14]] + HEX[b[15]]
  )
}
