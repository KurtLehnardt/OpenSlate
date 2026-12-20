/**
 * A small, strict ustar (POSIX tar) writer and reader for backups that
 * include photos (issue #207). Uncompressed, regular files only.
 *
 * It works on two tiny handle interfaces instead of the file system, so the
 * bytes are streamed in chunks of at most CHUNK_BYTES and a photo is never
 * held whole in JavaScript memory (and never as base64). lib/backup/expo-io.ts
 * puts the handles on expo-file-system's File.open() FileHandle.
 *
 * The reader treats every archive as hostile: it accepts only ustar headers
 * with a valid checksum, regular files, octal sizes, printable ASCII names and
 * bodies that fit in the file. Anything else (links, directories, pax or GNU
 * extension headers, base-256 sizes, truncation) throws TarError. Which names
 * are wanted, and where they may be written, is decided by the caller
 * (lib/backup/archive.ts).
 */

/** Size of a tar block: every header and every body padding is a multiple of it. */
export const BLOCK = 512
/** Largest buffer read or written in one call while copying a body. */
export const CHUNK_BYTES = 256 * 1024
/** Largest size an 11-digit octal field holds (8 GiB - 1). */
export const MAX_TAR_ENTRY_BYTES = 8 ** 11 - 1

/** Thrown for an archive that cannot be written or that the reader refuses. */
export class TarError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TarError'
  }
}

/** Sequential reads from a file. `read` returns fewer bytes than asked only at the end of the file. */
export interface ReadHandle {
  /** Total size of the file in bytes. */
  readonly size: number
  /** Bytes consumed so far (reads and skips). */
  readonly position: number
  read(length: number): Uint8Array
  /** Move forward without reading (a seek). */
  skip(length: number): void
  close(): void
}

/** Sequential writes to a file. */
export interface WriteHandle {
  write(bytes: Uint8Array): void
  close(): void
}

const ZERO_BLOCK = new Uint8Array(BLOCK)
const padding = (size: number) => (BLOCK - (size % BLOCK)) % BLOCK

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

const PRINTABLE = /^[\x20-\x7e]+$/

/**
 * True when `path` is a relative path of printable ASCII made of plain
 * segments: no leading '/', no '\', no empty, '.' or '..' segment. The writer
 * only writes such names and the reader refuses anything else.
 */
export function isPlainTarPath(path: string): boolean {
  if (!PRINTABLE.test(path) || path.includes('\\') || path.startsWith('/')) return false
  return path.split('/').every((s) => s !== '' && s !== '.' && s !== '..')
}

/** Split a path into ustar's prefix (<= 155) and name (<= 100) fields, or throw. */
function splitName(path: string): { prefix: string; name: string } {
  if (path.length <= 100) return { prefix: '', name: path }
  const cut = path.lastIndexOf('/', 155)
  if (cut > 0 && path.length - cut - 1 <= 100) return { prefix: path.slice(0, cut), name: path.slice(cut + 1) }
  throw new TarError(`Name too long for the archive: ${path.slice(0, 40)}`)
}

/** True when the writer can store `path` (plain and short enough). */
export function isWritableTarPath(path: string): boolean {
  if (!isPlainTarPath(path)) return false
  try {
    splitName(path)
    return true
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Header encoding
// ---------------------------------------------------------------------------

function putAscii(block: Uint8Array, offset: number, length: number, text: string): void {
  for (let i = 0; i < text.length && i < length; i++) block[offset + i] = text.charCodeAt(i)
}

/** `value` as `digits` octal digits followed by a NUL. */
function putOctal(block: Uint8Array, offset: number, digits: number, value: number): void {
  putAscii(block, offset, digits, value.toString(8).padStart(digits, '0'))
  block[offset + digits] = 0
}

function checksumOf(block: Uint8Array): number {
  let sum = 0
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : block[i]
  return sum
}

/** One ustar header for a regular file. `mtime` is in seconds. */
export function encodeHeader(path: string, size: number, mtime = 0): Uint8Array {
  if (!isPlainTarPath(path)) throw new TarError(`Invalid name for the archive: ${path.slice(0, 40)}`)
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_TAR_ENTRY_BYTES) {
    throw new TarError(`File too large for the archive: ${path.slice(0, 40)}`)
  }
  const { prefix, name } = splitName(path)
  const h = new Uint8Array(BLOCK)
  putAscii(h, 0, 100, name)
  putOctal(h, 100, 7, 0o644) // mode
  putOctal(h, 108, 7, 0) // uid
  putOctal(h, 116, 7, 0) // gid
  putOctal(h, 124, 11, size)
  putOctal(h, 136, 11, Math.max(0, Math.min(MAX_TAR_ENTRY_BYTES, Math.floor(mtime))))
  h[156] = 0x30 // '0': regular file
  putAscii(h, 257, 6, 'ustar\0')
  putAscii(h, 263, 2, '00')
  putAscii(h, 345, 155, prefix)
  // Checksum: six octal digits, NUL, space (computed with the field as spaces).
  putOctal(h, 148, 6, checksumOf(h))
  h[155] = 0x20
  return h
}

// ---------------------------------------------------------------------------
// Writer
// ---------------------------------------------------------------------------

/**
 * Append one regular file: header, exactly `size` bytes copied from `source`
 * in chunks of at most `chunkBytes`, then the padding. Throws when the source
 * ends early (the file shrank while being copied).
 */
export function writeEntry(
  sink: WriteHandle,
  path: string,
  size: number,
  source: ReadHandle,
  opts: { mtime?: number; chunkBytes?: number } = {}
): void {
  const chunk = Math.max(BLOCK, opts.chunkBytes ?? CHUNK_BYTES)
  sink.write(encodeHeader(path, size, opts.mtime))
  let left = size
  while (left > 0) {
    const bytes = source.read(Math.min(chunk, left))
    if (bytes.length === 0) throw new TarError(`A file changed while it was being copied: ${path.slice(0, 40)}`)
    sink.write(bytes.length > left ? bytes.subarray(0, left) : bytes)
    left -= bytes.length
  }
  const pad = padding(size)
  if (pad > 0) sink.write(ZERO_BLOCK.subarray(0, pad))
}

/** End of archive: two zero blocks. */
export function finishArchive(sink: WriteHandle): void {
  sink.write(ZERO_BLOCK)
  sink.write(ZERO_BLOCK)
}

/** Bytes one entry of `size` takes in an archive (header and padding included). */
export function entryBytes(size: number): number {
  return BLOCK + size + padding(size)
}

/** Bytes of the end-of-archive marker. */
export const END_BYTES = 2 * BLOCK

// ---------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------

export interface TarEntry {
  /** The full path (prefix/name), checked with isPlainTarPath. */
  path: string
  size: number
}

const isZeroBlock = (b: Uint8Array) => b.every((x) => x === 0)

function readAscii(block: Uint8Array, offset: number, length: number): string {
  let end = offset
  while (end < offset + length && block[end] !== 0) end++
  let s = ''
  for (let i = offset; i < end; i++) s += String.fromCharCode(block[i])
  return s
}

/** A strict octal field: optional leading spaces, octal digits, then NUL or space padding. */
function readOctal(block: Uint8Array, offset: number, length: number, what: string): number {
  if (block[offset] & 0x80) throw new TarError(`Unsupported ${what} encoding`)
  const raw = readAscii(block, offset, length)
  const m = /^ *([0-7]+)[ \0]*$/.exec(raw)
  if (!m) throw new TarError(`Invalid ${what} field`)
  const n = parseInt(m[1], 8)
  if (!Number.isSafeInteger(n)) throw new TarError(`Invalid ${what} field`)
  return n
}

/** Read exactly `length` bytes or throw (truncated). */
function readExactly(src: ReadHandle, length: number): Uint8Array {
  const first = src.read(length)
  if (first.length === length) return first
  const out = new Uint8Array(length)
  out.set(first)
  let have = first.length
  while (have < length) {
    const more = src.read(length - have)
    if (more.length === 0) throw new TarError('The archive is truncated')
    out.set(more, have)
    have += more.length
  }
  return out
}

function decodeHeader(h: Uint8Array): TarEntry {
  const stored = readOctal(h, 148, 8, 'checksum')
  if (stored !== checksumOf(h)) throw new TarError('Bad header checksum')
  if (readAscii(h, 257, 6) !== 'ustar' || h[262] !== 0) throw new TarError('Not a ustar archive')
  const type = h[156]
  // '0' and NUL are regular files. Links ('1', '2'), directories ('5'),
  // devices and every extension header ('x', 'g', 'L', 'K', ...) are refused.
  if (type !== 0x30 && type !== 0) {
    const t = String.fromCharCode(type)
    throw new TarError(t === '1' || t === '2' ? 'The archive contains a link' : `Unsupported entry type "${t}"`)
  }
  // A name or prefix that fills its field has no NUL; any byte outside
  // printable ASCII (UTF-8 names included) is refused below.
  const name = readAscii(h, 0, 100)
  const prefix = readAscii(h, 345, 155)
  const path = prefix ? `${prefix}/${name}` : name
  if (!isPlainTarPath(path)) throw new TarError('The archive contains an unsafe name')
  return { path, size: readOctal(h, 124, 12, 'size') }
}

/**
 * Walk the entries of an archive. Call next() for each header, then copyTo()
 * or nothing (next() skips an unread body by seeking). Sizes are checked
 * against what is left of the file before anything is read, so a huge size in
 * a header cannot make the reader allocate or wait.
 */
export class TarReader {
  /** Body bytes of the current entry not read yet. */
  private pending = 0
  /** Padding after the current body. */
  private pad = 0
  private ended = false

  constructor(private readonly src: ReadHandle) {}

  /** The next entry, or null at the end-of-archive marker. Throws TarError on anything malformed. */
  next(): TarEntry | null {
    if (this.ended) return null
    if (this.pending + this.pad > 0) this.src.skip(this.pending + this.pad)
    this.pending = 0
    this.pad = 0
    if (this.src.size - this.src.position < BLOCK) throw new TarError('The archive is truncated')
    const h = readExactly(this.src, BLOCK)
    if (isZeroBlock(h)) {
      this.ended = true
      return null
    }
    const entry = decodeHeader(h)
    const pad = padding(entry.size)
    if (entry.size + pad > this.src.size - this.src.position) throw new TarError('The archive is truncated')
    this.pending = entry.size
    this.pad = pad
    return entry
  }

  /**
   * Copy the current body to `sink` in chunks of at most `chunkBytes`.
   * Throws when the file ends early.
   */
  copyTo(sink: WriteHandle, chunkBytes = CHUNK_BYTES): void {
    const chunk = Math.max(BLOCK, chunkBytes)
    while (this.pending > 0) {
      const bytes = this.src.read(Math.min(chunk, this.pending))
      if (bytes.length === 0) throw new TarError('The archive is truncated')
      sink.write(bytes)
      this.pending -= bytes.length
    }
  }
}
