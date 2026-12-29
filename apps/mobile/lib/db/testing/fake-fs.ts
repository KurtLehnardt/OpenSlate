/**
 * An in-memory stand-in for expo-file-system's File / Directory / Paths, for
 * tests of the photo and picture file code. Use it as
 *   vi.mock('expo-file-system', async () => (await import('<path>/fake-fs')).fakeExpoFileSystem)
 * and inspect or seed `fakeFs` from the test (the same module instance).
 */
export const fakeFs = {
  /** File uri -> size. */
  files: new Map<string, number>(),
  /** File uri -> what text() reads. */
  texts: new Map<string, string>(),
  /** File uri -> what bytes() and base64() read. */
  bytes: new Map<string, Uint8Array>(),
  dirs: new Set<string>(),
  /** Directory uris whose delete() throws. */
  failDirDelete: new Set<string>(),
  /** File names whose move() throws. */
  failMove: new Set<string>(),
  /** File names whose delete() throws. */
  failDelete: new Set<string>(),
  /** File uri -> modification time (ms). A file without one reads as 0 (very old). */
  mtimes: new Map<string, number>(),
  reset(): void {
    this.files.clear()
    this.texts.clear()
    this.bytes.clear()
    this.dirs.clear()
    this.failDirDelete.clear()
    this.failMove.clear()
    this.failDelete.clear()
    this.mtimes.clear()
  },
}

type Part = string | { uri: string }
const join = (...parts: Part[]) =>
  parts
    .map((p) => (typeof p === 'string' ? p : p.uri))
    .join('/')
    .replace(/\/+/g, '/')
const parentOf = (uri: string) => uri.slice(0, uri.lastIndexOf('/'))

class File {
  uri: string
  constructor(...parts: Part[]) {
    this.uri = join(...parts)
  }
  get exists() {
    return fakeFs.files.has(this.uri)
  }
  get name() {
    return this.uri.split('/').pop()!
  }
  get size() {
    return fakeFs.files.get(this.uri) ?? 0
  }
  get modificationTime() {
    return fakeFs.files.has(this.uri) ? (fakeFs.mtimes.get(this.uri) ?? 0) : null
  }
  async text() {
    if (!fakeFs.files.has(this.uri)) throw new Error('missing')
    return fakeFs.texts.get(this.uri) ?? ''
  }
  async bytes() {
    if (!fakeFs.files.has(this.uri)) throw new Error('missing')
    return Uint8Array.from(fakeFs.bytes.get(this.uri) ?? [])
  }
  async base64() {
    return Buffer.from(await this.bytes()).toString('base64')
  }
  write(content: Uint8Array) {
    fakeFs.files.set(this.uri, content.length)
    fakeFs.bytes.set(this.uri, Uint8Array.from(content))
  }
  copy(dest: File) {
    if (!fakeFs.files.has(this.uri)) throw new Error('missing source')
    fakeFs.files.set(dest.uri, fakeFs.files.get(this.uri)!)
  }
  move(dest: File) {
    if (fakeFs.failMove.has(this.name)) throw new Error('EBUSY')
    if (!fakeFs.files.has(this.uri)) throw new Error('missing source')
    if (!fakeFs.dirs.has(parentOf(dest.uri))) throw new Error('no such folder')
    if (fakeFs.files.has(dest.uri)) throw new Error('destination exists')
    fakeFs.files.set(dest.uri, fakeFs.files.get(this.uri)!)
    // A move (rename) keeps the modification time.
    const mtime = fakeFs.mtimes.get(this.uri)
    if (mtime !== undefined) fakeFs.mtimes.set(dest.uri, mtime)
    fakeFs.files.delete(this.uri)
    fakeFs.mtimes.delete(this.uri)
    this.uri = dest.uri
  }
  delete() {
    if (fakeFs.failDelete.has(this.name)) throw new Error('EPERM')
    if (!fakeFs.files.delete(this.uri)) throw new Error('missing')
    fakeFs.mtimes.delete(this.uri)
  }
}

class Directory {
  uri: string
  constructor(...parts: Part[]) {
    this.uri = join(...parts)
  }
  get exists() {
    return fakeFs.dirs.has(this.uri)
  }
  create() {
    let p = this.uri
    while (p) {
      fakeFs.dirs.add(p)
      p = parentOf(p)
    }
  }
  /** Direct children only. */
  list() {
    const out: (File | Directory)[] = []
    const direct = (path: string) => path.startsWith(this.uri + '/') && !path.slice(this.uri.length + 1).includes('/')
    for (const path of fakeFs.files.keys()) if (direct(path)) out.push(new File(path))
    for (const d of fakeFs.dirs) if (direct(d)) out.push(new Directory(d))
    return out
  }
  delete() {
    if (fakeFs.failDirDelete.has(this.uri)) throw new Error('EACCES')
    // Like a real file system: a file that cannot be deleted keeps its folder.
    for (const p of fakeFs.files.keys()) {
      if (p.startsWith(this.uri + '/') && fakeFs.failDelete.has(p.split('/').pop()!)) throw new Error('EPERM')
    }
    for (const d of [...fakeFs.dirs]) if (d === this.uri || d.startsWith(this.uri + '/')) fakeFs.dirs.delete(d)
    for (const p of [...fakeFs.files.keys()]) if (p.startsWith(this.uri + '/')) fakeFs.files.delete(p)
  }
}

export const fakeExpoFileSystem = { File, Directory, Paths: { document: new Directory('/docs'), cache: new Directory('/cache') } }
