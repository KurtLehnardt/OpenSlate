import { beforeEach, describe, expect, it, vi } from 'vitest'

// An in-memory expo-file-system: paths -> contents; directories are prefixes.
const fs = vi.hoisted(() => ({ files: new Map<string, string>(), dirs: new Set<string>(), failList: false }))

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
    get name() {
      return this.uri.split('/').pop()!
    }
    get exists() {
      return fs.files.has(this.uri)
    }
    create() {
      if (fs.files.has(this.uri)) throw new Error('exists')
      fs.files.set(this.uri, '')
    }
    write(text: string) {
      fs.files.set(this.uri, text)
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
    list() {
      if (fs.failList) throw new Error('EACCES')
      const out: (File | Directory)[] = []
      for (const path of fs.files.keys()) {
        const rest = path.slice(this.uri.length + 1)
        if (path.startsWith(this.uri + '/') && !rest.includes('/')) out.push(new File(path))
      }
      for (const d of fs.dirs) {
        const rest = d.slice(this.uri.length + 1)
        if (d.startsWith(this.uri + '/') && !rest.includes('/')) out.push(new Directory(d))
      }
      return out
    }
    delete() {
      for (const d of [...fs.dirs]) if (d === this.uri || d.startsWith(this.uri + '/')) fs.dirs.delete(d)
      for (const f of [...fs.files.keys()]) if (f.startsWith(this.uri + '/')) fs.files.delete(f)
    }
  }
  return { File, Directory, Paths: { cache: new Directory('/app/Library/Caches') } }
})

const { deleteFileQuietly, sweepBackupCacheFiles, tmpDirUri, writeCacheFile } = await import('./cache-files')

beforeEach(() => {
  fs.files.clear()
  fs.dirs.clear()
  fs.dirs.add('/app/Library/Caches')
  fs.failList = false
})

describe('cache files', () => {
  it('writeCacheFile replaces an earlier copy', () => {
    fs.files.set('/app/Library/Caches/openslate-backup-2026-12-06.json', 'old')
    const f = writeCacheFile('openslate-backup-2026-12-06.json', 'new')
    expect(f.uri).toBe('/app/Library/Caches/openslate-backup-2026-12-06.json')
    expect(fs.files.get(f.uri)).toBe('new')
  })

  it('deleteFileQuietly deletes, and never throws for a missing file', () => {
    fs.files.set('/app/Library/Caches/DocumentPicker/a.json', '{}')
    expect(deleteFileQuietly('/app/Library/Caches/DocumentPicker/a.json')).toBe(true)
    expect(fs.files.size).toBe(0)
    expect(deleteFileQuietly('/app/Library/Caches/DocumentPicker/a.json')).toBe(true)
  })

  it('sweeps backup copies, every picker copy, the restore staging folder and the tmp Inbox, and nothing else', () => {
    fs.dirs.add('/app/Library/Caches/DocumentPicker')
    fs.dirs.add('/app/Library/Caches/openslate-restore-staging')
    fs.dirs.add('/app/Library/Caches/openslate-restore-staging/photos')
    fs.files.set('/app/Library/Caches/openslate-restore-staging/photos/a.jpg', 'x')
    fs.dirs.add('/app/Library/Caches/other')
    fs.dirs.add('/app/tmp')
    fs.dirs.add('/app/tmp/com.example.app-Inbox')
    fs.dirs.add('/app/tmp/unrelated')
    const keep = [
      '/app/Library/Caches/image.png',
      '/app/Library/Caches/notes.json',
      '/app/Library/Caches/other/openslate-backup-x.json',
      '/app/tmp/loose.png',
      '/app/tmp/unrelated/a.png',
    ]
    const gone = [
      '/app/Library/Caches/openslate-backup-2026-12-01.json',
      '/app/Library/Caches/OPENSLATE-BACKUP-2026-12-02.JSON',
      '/app/Library/Caches/openslate-backup-2026-12-03-with-photos.tar',
      '/app/Library/Caches/openslate-backup-archive-part.json',
      '/app/Library/Caches/DocumentPicker/7A1B.tar',
      '/app/Library/Caches/DocumentPicker/9F2C.json',
      '/app/Library/Caches/DocumentPicker/backup.JSON',
      '/app/Library/Caches/DocumentPicker/photo.png',
      '/app/Library/Caches/DocumentPicker/IMG_0001.HEIC',
      '/app/tmp/com.example.app-Inbox/picked.jpg',
    ]
    for (const p of [...keep, ...gone]) fs.files.set(p, 'x')
    expect(sweepBackupCacheFiles()).toBe(gone.length + 1) // + the staging folder
    expect([...fs.files.keys()].sort()).toEqual([...keep].sort())
    expect(fs.dirs.has('/app/Library/Caches/openslate-restore-staging')).toBe(false)
  })

  it('finds the tmp folder from the Caches folder', () => {
    expect(tmpDirUri('file:///var/mobile/Containers/Data/Application/ABC/Library/Caches/')).toBe(
      'file:///var/mobile/Containers/Data/Application/ABC/tmp'
    )
    expect(tmpDirUri('/elsewhere')).toBeNull()
  })

  it('works when the picker folder does not exist', () => {
    fs.files.set('/app/Library/Caches/openslate-backup-2026-12-01.json', 'x')
    expect(sweepBackupCacheFiles()).toBe(1)
  })

  it('throws when a folder cannot be listed (eraseAll reports cachesSwept: false)', () => {
    fs.failList = true
    expect(() => sweepBackupCacheFiles()).toThrow(/EACCES/)
  })
})
