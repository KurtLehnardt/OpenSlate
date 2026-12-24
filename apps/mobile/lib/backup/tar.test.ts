import { describe, expect, it } from 'vitest'
import {
  BLOCK,
  END_BYTES,
  TarError,
  TarReader,
  encodeHeader,
  entryBytes,
  finishArchive,
  isPlainTarPath,
  isWritableTarPath,
  writeEntry,
  type ReadHandle,
  type WriteHandle,
} from './tar'
import { perfBudget } from '../testing/perf-budget'

/** A growable in-memory sink. */
function memSink() {
  const parts: Uint8Array[] = []
  let maxWrite = 0
  const sink: WriteHandle = {
    write: (b) => {
      maxWrite = Math.max(maxWrite, b.length)
      parts.push(b.slice())
    },
    close: () => undefined,
  }
  const bytes = () => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
    let o = 0
    for (const p of parts) {
      out.set(p, o)
      o += p.length
    }
    return out
  }
  return { sink, bytes, maxWrite: () => maxWrite }
}

function memSource(data: Uint8Array, opts: { shortReads?: boolean } = {}): ReadHandle & { maxRead: number } {
  let pos = 0
  const h = {
    maxRead: 0,
    get size() {
      return data.length
    },
    get position() {
      return pos
    },
    read(n: number) {
      h.maxRead = Math.max(h.maxRead, n)
      // Some file handles return fewer bytes than asked; the reader must cope.
      const take = opts.shortReads ? Math.min(n, 100) : n
      const out = data.slice(pos, Math.min(data.length, pos + take))
      pos += out.length
      return out
    },
    skip(n: number) {
      pos = Math.min(data.length, pos + n)
    },
    close: () => undefined,
  }
  return h
}

const bytesOf = (n: number, seed = 1) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 0xff)

function archive(entries: [string, Uint8Array][]): Uint8Array {
  const m = memSink()
  for (const [path, body] of entries) writeEntry(m.sink, path, body.length, memSource(body))
  finishArchive(m.sink)
  return m.bytes()
}

function readAll(data: Uint8Array, opts: { shortReads?: boolean } = {}): [string, Uint8Array][] {
  const r = new TarReader(memSource(data, opts))
  const out: [string, Uint8Array][] = []
  for (let e = r.next(); e; e = r.next()) {
    const m = memSink()
    r.copyTo(m.sink)
    out.push([e.path, m.bytes()])
  }
  return out
}

/** Rewrite a header in place with a fixed checksum. */
function patchHeader(data: Uint8Array, at: number, edit: (h: Uint8Array) => void): Uint8Array {
  const out = data.slice()
  const h = out.subarray(at, at + BLOCK)
  edit(h)
  let sum = 0
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : h[i]
  const s = sum.toString(8).padStart(6, '0')
  for (let i = 0; i < 6; i++) h[148 + i] = s.charCodeAt(i)
  h[154] = 0
  h[155] = 0x20
  return out
}

const put = (h: Uint8Array, off: number, text: string, len = text.length) => {
  h.fill(0, off, off + len)
  for (let i = 0; i < text.length; i++) h[off + i] = text.charCodeAt(i)
}

describe('tar writer and reader', () => {
  it('round-trips entries of many sizes, with short reads too', () => {
    const entries: [string, Uint8Array][] = [
      ['openslate-backup.json', new TextEncoder().encode('{"a":1}')],
      ['photos/empty.jpg', new Uint8Array(0)],
      ['photos/block.jpg', bytesOf(BLOCK, 2)],
      ['photos/odd.png', bytesOf(1000, 3)],
      ['reward-images/r.webp', bytesOf(300_001, 4)],
    ]
    const data = archive(entries)
    expect(data.length).toBe(entries.reduce((n, [, b]) => n + entryBytes(b.length), 0) + END_BYTES)
    expect(data.length % BLOCK).toBe(0)
    expect(readAll(data)).toEqual(entries)
    expect(readAll(data, { shortReads: true })).toEqual(entries)
  }, perfBudget(30_000))

  it('stores names longer than 100 characters in the ustar prefix', () => {
    const name = `photos/${'a'.repeat(96)}.jpg`
    expect(isWritableTarPath(name)).toBe(true)
    expect(readAll(archive([[name, bytesOf(10)]]))[0][0]).toBe(name)
    expect(isWritableTarPath('x'.repeat(101))).toBe(false)
  })

  it('writes headers that other tools read (ustar magic, octal size, checksum)', () => {
    const h = encodeHeader('photos/a.jpg', 1234, 1_700_000_000)
    const text = (o: number, n: number) => String.fromCharCode(...h.subarray(o, o + n))
    expect(text(257, 6)).toBe('ustar\0')
    expect(text(124, 12)).toBe('00000002322\0')
    expect(String.fromCharCode(h[156])).toBe('0')
  })

  it('copies in chunks no larger than asked', () => {
    const body = bytesOf(1_000_000)
    const src = memSource(body)
    const m = memSink()
    writeEntry(m.sink, 'photos/a.jpg', body.length, src, { chunkBytes: 64 * 1024 })
    expect(src.maxRead).toBeLessThanOrEqual(64 * 1024)
    expect(m.maxWrite()).toBeLessThanOrEqual(64 * 1024)
  })

  it('refuses to write a file that shrank while being copied', () => {
    const m = memSink()
    expect(() => writeEntry(m.sink, 'photos/a.jpg', 100, memSource(bytesOf(50)))).toThrow(TarError)
  })

  it('refuses unsafe names when writing', () => {
    for (const bad of ['/etc/passwd', '../x.jpg', 'photos/../x.jpg', 'a\\b', 'photos//a.jpg', 'é.jpg', '']) {
      expect(isPlainTarPath(bad)).toBe(false)
      expect(() => encodeHeader(bad, 1)).toThrow(TarError)
    }
  })
})

describe('hostile archives', () => {
  const good = archive([['photos/a.jpg', bytesOf(700)]])

  const refuses = (data: Uint8Array, message: RegExp) => expect(() => readAll(data)).toThrow(message)

  it('refuses path traversal and absolute names', () => {
    refuses(patchHeader(good, 0, (h) => put(h, 0, '../../etc/x.jpg', 100)), /unsafe name/)
    refuses(patchHeader(good, 0, (h) => put(h, 0, '/etc/x.jpg', 100)), /unsafe name/)
    refuses(patchHeader(good, 0, (h) => put(h, 0, 'photos/./a.jpg', 100)), /unsafe name/)
    refuses(patchHeader(good, 0, (h) => put(h, 345, '..', 155)), /unsafe name/)
  })

  it('refuses symlinks, hardlinks, directories and extension headers', () => {
    refuses(patchHeader(good, 0, (h) => (h[156] = 0x32)), /link/)
    refuses(patchHeader(good, 0, (h) => (h[156] = 0x31)), /link/)
    refuses(patchHeader(good, 0, (h) => (h[156] = 0x35)), /Unsupported entry type "5"/)
    refuses(patchHeader(good, 0, (h) => (h[156] = 0x78)), /Unsupported entry type "x"/)
    refuses(patchHeader(good, 0, (h) => (h[156] = 0x4c)), /Unsupported entry type "L"/)
  })

  it('refuses non-ASCII names (UTF-8 bytes)', () => {
    refuses(
      patchHeader(good, 0, (h) => {
        h.fill(0, 0, 100)
        h.set([0x70, 0xc3, 0xa9, 0x2e, 0x6a, 0x70, 0x67], 0)
      }),
      /unsafe name/
    )
  })

  it('refuses a huge size in a header without reading or allocating it', () => {
    refuses(patchHeader(good, 0, (h) => put(h, 124, '77777777777\0', 12)), /truncated/)
    // Base-256 (GNU) sizes are not octal: refused outright.
    refuses(patchHeader(good, 0, (h) => (h[124] = 0x80)), /Unsupported size/)
    refuses(patchHeader(good, 0, (h) => put(h, 124, '0000000009x\0', 12)), /Invalid size/)
  })

  it('refuses a bad checksum and a non-ustar header', () => {
    const bad = good.slice()
    bad[0] ^= 1
    refuses(bad, /checksum/)
    refuses(patchHeader(good, 0, (h) => put(h, 257, 'xxxxx\0', 6)), /Not a ustar/)
  })

  it('refuses truncated archives at every cut point', () => {
    for (const cut of [1, 100, BLOCK - 1, BLOCK, BLOCK + 10, BLOCK + 700, 2 * BLOCK - 1, 2 * BLOCK, good.length - BLOCK - 1]) {
      refuses(good.slice(0, cut), /truncated/)
    }
    expect(readAll(good.slice(0, good.length - BLOCK))).toHaveLength(1) // one end block is enough
  })

  it('skips an unread body by seeking, never by reading it', () => {
    const data = archive([
      ['photos/a.jpg', bytesOf(1_000_000)],
      ['photos/b.jpg', bytesOf(10)],
    ])
    const src = memSource(data)
    const r = new TarReader(src)
    expect(r.next()?.path).toBe('photos/a.jpg')
    expect(r.next()?.path).toBe('photos/b.jpg')
    expect(r.next()).toBeNull()
    expect(src.maxRead).toBe(BLOCK)
  })
})
