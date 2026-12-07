import { beforeEach, describe, expect, it, vi } from 'vitest'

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
    delete() {
      if (fs.failDirDelete) throw new Error('EACCES')
      fs.dirs.delete(this.uri)
      for (const p of [...fs.files.keys()]) if (p.startsWith(this.uri + '/')) fs.files.delete(p)
    }
  }
  return { File, Directory, Paths: { document: new Directory('/docs') } }
})

const { deleteRewardImageFile, deleteRewardImageValue, deleteRewardImagesFolder, rewardImageUri, storeRewardImage } =
  await import('./reward-image-files')

beforeEach(() => {
  fs.files.clear()
  fs.dirs.clear()
  fs.failDirDelete = false
})

describe('storeRewardImage', () => {
  it('copies into reward-images/ and creates the folder', () => {
    fs.files.set('/cache/pick.jpg', 1000)
    expect(storeRewardImage('/cache/pick.jpg', 'abc.jpg')).toBe('abc.jpg')
    expect(fs.files.has('/docs/reward-images/abc.jpg')).toBe(true)
    expect(fs.dirs.has('/docs/reward-images')).toBe(true)
  })

  it('deletes a copy over 2 MB and says why', () => {
    fs.files.set('/cache/big.png', 3 * 1024 * 1024)
    expect(() => storeRewardImage('/cache/big.png', 'big.png')).toThrow(/2 MB/)
    expect(fs.files.has('/docs/reward-images/big.png')).toBe(false)
  })

  it('refuses unsafe names before touching the file system', () => {
    fs.files.set('/cache/x.png', 10)
    expect(() => storeRewardImage('/cache/x.png', '../x.png')).toThrow()
    expect(fs.files.size).toBe(1)
  })
})

describe('rewardImageUri', () => {
  it('resolves an existing file and returns null for a missing or unsafe one', () => {
    fs.files.set('/docs/reward-images/a.png', 5)
    expect(rewardImageUri('a.png')).toBe('/docs/reward-images/a.png')
    expect(rewardImageUri('gone.png')).toBeNull()
    expect(rewardImageUri('../a.png')).toBeNull()
  })
})

describe('deletes', () => {
  it('deletes the file a file: value names, and nothing for other values', () => {
    fs.files.set('/docs/reward-images/a.png', 5)
    fs.files.set('/docs/reward-images/b.png', 5)
    deleteRewardImageValue('icon:toy')
    deleteRewardImageValue('https://x.test/a.png')
    deleteRewardImageValue(null)
    deleteRewardImageValue('file:../../etc.png')
    expect(fs.files.size).toBe(2)
    deleteRewardImageValue('file:a.png')
    expect([...fs.files.keys()]).toEqual(['/docs/reward-images/b.png'])
  })

  it('never throws for a file that is already gone', () => {
    expect(deleteRewardImageFile('nope.png')).toBe(true)
    expect(() => deleteRewardImageValue('file:nope.png')).not.toThrow()
  })

  it('deletes the whole folder, and is a no-op without one', () => {
    expect(() => deleteRewardImagesFolder()).not.toThrow()
    fs.dirs.add('/docs/reward-images')
    fs.files.set('/docs/reward-images/a.png', 5)
    fs.files.set('/docs/reward-images/b.heic', 5)
    deleteRewardImagesFolder()
    expect(fs.dirs.has('/docs/reward-images')).toBe(false)
    expect(fs.files.size).toBe(0)
  })

  it('reports a folder that cannot be deleted', () => {
    fs.dirs.add('/docs/reward-images')
    fs.failDirDelete = true
    expect(() => deleteRewardImagesFolder()).toThrow(/EACCES/)
  })
})
