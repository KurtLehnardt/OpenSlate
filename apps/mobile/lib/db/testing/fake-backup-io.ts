/**
 * An in-memory BackupIo (lib/backup/archive.ts) for tests, byte-accurate, that
 * records the largest buffer ever read or written in one call and every
 * readText, so a test can prove photo bytes were streamed in chunks.
 *
 * A file is either real bytes or VIRTUAL: a size whose bytes are generated
 * on read, so a test can back up hundreds of large photos without holding
 * them. A uri in `discard` is written to a counter only (its bytes are
 * dropped), for the same reason.
 */
import type { BackupIo, BackupPaths } from '../../backup/archive'
import type { ReadHandle, WriteHandle } from '../../backup/tar'

type Content = Uint8Array | { virtualSize: number; seed: number }

/** Byte `i` of a virtual file with `seed`. */
export const virtualByte = (seed: number, i: number) => (i * 7 + seed * 13 + (i >>> 9)) & 0xff

export interface FakeBackupIo extends BackupIo {
  files: Map<string, Content>
  dirs: Set<string>
  /** Free space reported (null: unknown). */
  free: number | null
  /** Uris whose writes are only counted. */
  discard: Set<string>
  /** Bytes written to each discarded uri. */
  discarded: Map<string, number>
  /** Largest single read / write, in bytes. */
  peakRead: number
  peakWrite: number
  /** Uris passed to readText. */
  readTextCalls: string[]
  /** Uris whose move throws. */
  failMove: Set<string>
  /** Open handles (must be 0 when a flow is done). */
  openHandles: number
  bytes(uri: string): Uint8Array
  putVirtual(uri: string, size: number, seed?: number): void
  put(uri: string, bytes: Uint8Array | string): void
  /** Every file and folder uri under `prefix`. */
  under(prefix: string): string[]
  /** Every file uri under `prefix`. */
  filesUnder(prefix: string): string[]
}

const parentOf = (uri: string) => uri.slice(0, uri.lastIndexOf('/'))

export function makeFakeBackupIo(): FakeBackupIo {
  const io: FakeBackupIo = {
    files: new Map(),
    dirs: new Set(),
    free: null,
    discard: new Set(),
    discarded: new Map(),
    peakRead: 0,
    peakWrite: 0,
    readTextCalls: [],
    failMove: new Set(),
    openHandles: 0,

    put(uri, bytes) {
      io.makeDir(parentOf(uri))
      io.files.set(uri, typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes)
    },
    putVirtual(uri, size, seed = 1) {
      io.makeDir(parentOf(uri))
      io.files.set(uri, { virtualSize: size, seed })
    },
    bytes(uri) {
      const c = io.files.get(uri)
      if (!c) throw new Error(`missing ${uri}`)
      if (c instanceof Uint8Array) return c
      return Uint8Array.from({ length: c.virtualSize }, (_, i) => virtualByte(c.seed, i))
    },
    under(prefix) {
      return [...io.files.keys(), ...io.dirs].filter((u) => u === prefix || u.startsWith(prefix + '/')).sort()
    },

    filesUnder(prefix) {
      return [...io.files.keys()].filter((u) => u.startsWith(prefix + '/')).sort()
    },

    openRead(uri): ReadHandle {
      const c = io.files.get(uri)
      if (!c) throw new Error(`cannot open ${uri}`)
      const size = c instanceof Uint8Array ? c.length : c.virtualSize
      let pos = 0
      let open = true
      io.openHandles++
      return {
        get size() {
          return size
        },
        get position() {
          return pos
        },
        read(n) {
          if (!open) throw new Error('closed')
          io.peakRead = Math.max(io.peakRead, n)
          const end = Math.min(size, pos + n)
          let out: Uint8Array
          if (c instanceof Uint8Array) out = c.slice(pos, end)
          else {
            out = new Uint8Array(end - pos)
            for (let i = 0; i < out.length; i++) out[i] = virtualByte(c.seed, pos + i)
          }
          pos = end
          return out
        },
        skip(n) {
          pos = Math.min(size, pos + n)
        },
        close() {
          if (open) io.openHandles--
          open = false
        },
      }
    },
    openWrite(uri): WriteHandle {
      if (!io.dirs.has(parentOf(uri))) throw new Error(`no folder for ${uri}`)
      const parts: Uint8Array[] = []
      let count = 0
      let open = true
      io.openHandles++
      const discard = io.discard.has(uri)
      const flush = () => {
        if (discard) {
          io.discarded.set(uri, count)
          io.files.set(uri, { virtualSize: count, seed: 0 })
          return
        }
        const out = new Uint8Array(count)
        let o = 0
        for (const p of parts) {
          out.set(p, o)
          o += p.length
        }
        io.files.set(uri, out)
      }
      flush()
      return {
        write(b) {
          if (!open) throw new Error('closed')
          io.peakWrite = Math.max(io.peakWrite, b.length)
          count += b.length
          if (!discard) parts.push(b.slice())
        },
        close() {
          if (open) {
            io.openHandles--
            flush()
          }
          open = false
        },
      }
    },
    writeText(uri, text) {
      if (!io.dirs.has(parentOf(uri))) throw new Error(`no folder for ${uri}`)
      io.files.set(uri, new TextEncoder().encode(text))
    },
    async readText(uri) {
      io.readTextCalls.push(uri)
      return new TextDecoder().decode(io.bytes(uri))
    },
    fileSize(uri) {
      const c = io.files.get(uri)
      if (!c) return null
      return c instanceof Uint8Array ? c.length : c.virtualSize
    },
    freeBytes() {
      return io.free
    },
    makeDir(uri) {
      let p = uri
      while (p) {
        io.dirs.add(p)
        p = parentOf(p)
      }
    },
    remove(uri) {
      io.files.delete(uri)
      for (const f of [...io.files.keys()]) if (f.startsWith(uri + '/')) io.files.delete(f)
      for (const d of [...io.dirs]) if (d === uri || d.startsWith(uri + '/')) io.dirs.delete(d)
    },
    move(from, to) {
      if (io.failMove.has(from)) throw new Error('EBUSY')
      const c = io.files.get(from)
      if (!c) throw new Error('missing source')
      if (io.files.has(to)) throw new Error('destination exists')
      if (!io.dirs.has(parentOf(to))) throw new Error('no such folder')
      io.files.set(to, c)
      io.files.delete(from)
    },
  }
  return io
}

/** The paths the tests use. */
export const FAKE_PATHS: BackupPaths = {
  cache: '/cache',
  photos: '/docs/photos',
  rewardImages: '/docs/reward-images',
  recipeImages: '/docs/recipe-images',
  staging: '/cache/openslate-restore-staging',
}
