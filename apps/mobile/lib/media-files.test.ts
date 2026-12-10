import { beforeEach, describe, expect, it, vi } from 'vitest'

// lib/utils imports the React Native polyfill (Flow source); Node has crypto already.
vi.mock('react-native-get-random-values', () => ({}))

const fs = vi.hoisted(() => ({
  files: new Map<string, number>(), // uri -> size
  dirs: new Set<string>(),
  failDirDelete: false,
}))

vi.mock('expo-file-system', () => {
  const join = (...parts: (string | { uri: string })[]) =>
    parts
      .map((p) => (typeof p === 'string' ? p : p.uri))
      .join('/')
      .replace(/\/+/g, '/')
  class File {
    uri: string
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(...parts)
    }
    get exists() {
      return fs.files.has(this.uri)
    }
    get name() {
      return this.uri.split('/').pop()!
    }
    get size() {
      return fs.files.get(this.uri) ?? 0
    }
    copy(dest: File) {
      if (!fs.files.has(this.uri)) throw new Error('missing source')
      fs.files.set(dest.uri, fs.files.get(this.uri)!)
    }
    delete() {
      if (!fs.files.delete(this.uri)) throw new Error('missing')
    }
  }
  class Directory {
    uri: string
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(...parts)
    }
    get exists() {
      return fs.dirs.has(this.uri)
    }
    create() {
      fs.dirs.add(this.uri)
    }
    list() {
      const out: (File | Directory)[] = []
      for (const path of fs.files.keys()) {
        if (path.startsWith(this.uri + '/') && !path.slice(this.uri.length + 1).includes('/')) out.push(new File(path))
      }
      for (const d of fs.dirs) {
        if (d.startsWith(this.uri + '/')) out.push(new Directory(d))
      }
      return out
    }
    delete() {
      if (fs.failDirDelete) throw new Error('EACCES')
      fs.dirs.delete(this.uri)
      for (const p of [...fs.files.keys()]) if (p.startsWith(this.uri + '/')) fs.files.delete(p)
    }
  }
  return { File, Directory, Paths: { document: new Directory('/docs') } }
})

const {
  deleteMediaFile,
  deleteMediaFolder,
  mediaFileUri,
  resetMediaSessionForTests,
  storeMediaFile,
  sweepOrphanMediaFiles,
} = await import('./media-files')
const { runMigrations } = await import('./db/migrations')
const { openNodeDriver } = await import('./db/testing/node-driver')

beforeEach(() => {
  fs.files.clear()
  fs.dirs.clear()
  fs.failDirDelete = false
  resetMediaSessionForTests()
})

const DIR = '/docs/photos'

describe('storeMediaFile', () => {
  it('copies into photos/ and creates the folder', () => {
    fs.files.set('/cache/pick.heic', 1000)
    expect(storeMediaFile('/cache/pick.heic', 'abc.heic')).toBe('abc.heic')
    expect(fs.files.has(`${DIR}/abc.heic`)).toBe(true)
    expect(fs.dirs.has(DIR)).toBe(true)
  })

  it.each(['../x.png', 'a/b.png', 'x.exe', '.hidden.jpg', 'a..b.jpg', ''])('refuses %j before touching the file system', (name) => {
    fs.files.set('/cache/x.png', 10)
    expect(() => storeMediaFile('/cache/x.png', name)).toThrow('Invalid photo file name.')
    expect([...fs.files.keys()]).toEqual(['/cache/x.png'])
    expect(fs.dirs.size).toBe(0)
  })
})

describe('mediaFileUri', () => {
  it('resolves an existing file at render time and returns null for a missing or unsafe one', () => {
    fs.files.set(`${DIR}/a.jpg`, 5)
    fs.files.set('/docs/secret.jpg', 5)
    expect(mediaFileUri('a.jpg')).toBe(`${DIR}/a.jpg`)
    expect(mediaFileUri('gone.jpg')).toBeNull() // restored row, file not on this device
    expect(mediaFileUri('../secret.jpg')).toBeNull()
    expect(mediaFileUri('/docs/secret.jpg')).toBeNull()
  })
})

describe('deletes', () => {
  it('deletes one file by name, never an unsafe name, and never throws for a missing file', () => {
    fs.files.set(`${DIR}/a.jpg`, 5)
    fs.files.set('/docs/keep.jpg', 5)
    expect(deleteMediaFile('../keep.jpg')).toBe(false)
    expect(deleteMediaFile('a.jpg')).toBe(true)
    expect(deleteMediaFile('nope.jpg')).toBe(true)
    expect([...fs.files.keys()]).toEqual(['/docs/keep.jpg'])
  })

  it('deletes the whole folder (Erase all data), and is a no-op without one', () => {
    expect(() => deleteMediaFolder()).not.toThrow()
    fs.dirs.add(DIR)
    fs.files.set(`${DIR}/a.jpg`, 5)
    fs.files.set(`${DIR}/b.mov`, 5)
    fs.files.set('/docs/reward-images/r.png', 5)
    deleteMediaFolder()
    expect(fs.dirs.has(DIR)).toBe(false)
    expect([...fs.files.keys()]).toEqual(['/docs/reward-images/r.png'])
  })

  it('reports a folder that cannot be deleted', () => {
    fs.dirs.add(DIR)
    fs.failDirDelete = true
    expect(() => deleteMediaFolder()).toThrow(/EACCES/)
  })
})

describe('sweepOrphanMediaFiles', () => {
  async function dbWith(names: string[]) {
    const d = openNodeDriver()
    await runMigrations(d)
    await d.run(`INSERT INTO households (id, name) VALUES ('h1', 'Home')`)
    for (const [i, n] of names.entries()) {
      await d.run(`INSERT INTO media (id, household_id, file_name) VALUES (?, 'h1', ?)`, [`m${i}`, n])
    }
    return d
  }

  it('deletes files no media row names, keeps the named ones and everything outside the folder', async () => {
    const d = await dbWith(['keep.jpg', 'missing.png'])
    fs.dirs.add(DIR)
    fs.dirs.add(`${DIR}/sub`)
    for (const n of ['keep.jpg', 'orphan.jpg', 'old.mov', 'stray.txt']) fs.files.set(`${DIR}/${n}`, 5)
    fs.files.set('/docs/reward-images/r.png', 5)
    expect(await sweepOrphanMediaFiles(d)).toBe(3)
    expect([...fs.files.keys()].sort()).toEqual([`${DIR}/keep.jpg`, '/docs/reward-images/r.png'])
    expect(fs.dirs.has(`${DIR}/sub`)).toBe(true)
    d.close()
  })

  it('is a no-op without a folder', async () => {
    const d = await dbWith([])
    expect(await sweepOrphanMediaFiles(d)).toBe(0)
    d.close()
  })

  it('keeps a file stored by this session whose row is not saved yet (an import in progress)', async () => {
    const d = await dbWith([])
    fs.files.set('/cache/p.jpg', 5)
    storeMediaFile('/cache/p.jpg', 'new.jpg')
    fs.files.set(`${DIR}/crash-leftover.jpg`, 5)
    expect(await sweepOrphanMediaFiles(d)).toBe(1)
    expect(fs.files.has(`${DIR}/new.jpg`)).toBe(true)
    // The next launch (a new session) sweeps it if its row never arrived.
    resetMediaSessionForTests()
    expect(await sweepOrphanMediaFiles(d)).toBe(1)
    expect(fs.files.has(`${DIR}/new.jpg`)).toBe(false)
    d.close()
  })

  it('after a restore: removes the files of replaced rows and tolerates restored rows whose file is missing', async () => {
    // The device had a.jpg and b.jpg; the restored backup names b.jpg and c.jpg.
    const d = await dbWith(['b.jpg', 'c.jpg'])
    fs.dirs.add(DIR)
    fs.files.set(`${DIR}/a.jpg`, 5)
    fs.files.set(`${DIR}/b.jpg`, 5)
    expect(await sweepOrphanMediaFiles(d)).toBe(1)
    expect([...fs.files.keys()]).toEqual([`${DIR}/b.jpg`])
    expect(mediaFileUri('c.jpg')).toBeNull()
    d.close()
  })

  it('deletes nothing when the media rows cannot be read', async () => {
    fs.dirs.add(DIR)
    fs.files.set(`${DIR}/a.jpg`, 5)
    const broken = {
      all: async () => {
        throw new Error('locked')
      },
    } as unknown as Parameters<typeof sweepOrphanMediaFiles>[0]
    await expect(sweepOrphanMediaFiles(broken)).rejects.toThrow(/locked/)
    expect(fs.files.size).toBe(1)
  })
})
