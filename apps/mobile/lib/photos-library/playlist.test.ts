/**
 * The playlist of Photos library albums (docs/specs/photos-library-albums.md),
 * against a fake library: page by page, photos and videos, the video length
 * rule, missing albums and assets, failures that leave the rest playing, the
 * access states, and the feed that reads again on a timer and on foreground.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SELECTED_PHOTOS_REF, type LibraryAlbumRef } from './albums'
import {
  LIBRARY_ENTRY_PREFIX,
  LIBRARY_FOREGROUND_GAP_MS,
  LIBRARY_MAX_VIDEO_SECONDS,
  LIBRARY_REFRESH_MS,
  MAX_PAGES_PER_ALBUM,
  createLibraryFeed,
  libraryEntryOf,
  libraryPlaylist,
  sameEntries,
} from './playlist'
import type { AssetQuery } from './native'
import { DENIED, LIMITED, UNDETERMINED, fakeLibrary, photo, video, type FakeAlbum } from './testing/fake-port'
import type { PlaylistEntry } from '../screensaver/playlist'

const ref = (id: string, title = `Album ${id}`, type: LibraryAlbumRef['type'] = 'album'): LibraryAlbumRef => ({ kind: 'library', id, title, type })
const fakeAlbum = (id: string, assets: FakeAlbum['assets'], extra: Partial<FakeAlbum> = {}): FakeAlbum => ({ id, title: `Album ${id}`, type: 'album', assets, ...extra })
const photos = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => photo(`${prefix}${i}`))
const ids = (list: readonly PlaylistEntry[]) => list.map((e) => e.id.slice(LIBRARY_ENTRY_PREFIX.length))
const queries = (lib: ReturnType<typeof fakeLibrary>) => lib.calls.filter((c) => c.method === 'getAssets').map((c) => c.arg as AssetQuery)

describe('libraryEntryOf', () => {
  it('a photo plays from its ph:// uri, with no file of its own', () => {
    expect(libraryEntryOf(photo('p1'))).toEqual({
      id: 'lib:p1',
      fileName: '',
      caption: null,
      kind: 'photo',
      durationSeconds: null,
      assetId: 'p1',
      assetUri: 'ph://p1/L0/001',
    })
  })

  it(`the video rule: up to ${LIBRARY_MAX_VIDEO_SECONDS} seconds plays (length rounded); longer, slow motion or not a photo or video is left out`, () => {
    expect(libraryEntryOf(video('v1', 12.6))).toMatchObject({ kind: 'video', durationSeconds: 13, assetId: 'v1' })
    expect(libraryEntryOf(video('v2', LIBRARY_MAX_VIDEO_SECONDS))).toMatchObject({ kind: 'video', durationSeconds: LIBRARY_MAX_VIDEO_SECONDS })
    expect(libraryEntryOf(video('v3', LIBRARY_MAX_VIDEO_SECONDS + 0.5))).toBeNull()
    expect(libraryEntryOf(video('v4', 8, ['highFrameRate']))).toBeNull()
    // Cinematic and spatial videos may come back as compositions too (an exported copy): left out.
    expect(libraryEntryOf(video('v7', 8, ['videoCinematic']))).toBeNull()
    expect(libraryEntryOf(video('v8', 8, ['spatialMedia']))).toBeNull()
    expect(libraryEntryOf(video('v9', 8, ['hdr']))).toMatchObject({ kind: 'video' })
    expect(libraryEntryOf({ id: 'a1', uri: 'ph://a1', mediaType: 'audio' })).toBeNull()
    expect(libraryEntryOf({ id: 'u1', uri: 'ph://u1', mediaType: 'unknown' })).toBeNull()
  })

  it('a video of unknown length plays (the slideshow moves past it at its hold limit)', () => {
    expect(libraryEntryOf({ id: 'v5', uri: 'ph://v5', mediaType: 'video' })).toMatchObject({ kind: 'video', durationSeconds: null })
    expect(libraryEntryOf({ id: 'v6', uri: 'ph://v6', mediaType: 'video', duration: Number.NaN })).toMatchObject({ durationSeconds: null })
  })

  it('an asset without an id or uri is skipped', () => {
    expect(libraryEntryOf({ id: '', uri: 'ph://x', mediaType: 'photo' })).toBeNull()
    expect(libraryEntryOf({ id: 'x', uri: '', mediaType: 'photo' })).toBeNull()
  })
})

describe('libraryPlaylist', () => {
  it('no albums chosen: reads nothing at all, not even the permission', async () => {
    const lib = fakeLibrary({ albums: [fakeAlbum('a', photos('a', 3))] })
    expect(await libraryPlaylist([], lib.port)).toEqual([])
    expect(lib.calls).toEqual([])
  })

  it('reads an album page by page, newest first as PhotoKit gives them, until the last page', async () => {
    const lib = fakeLibrary({ albums: [fakeAlbum('a', photos('a', 7))] })
    const list = await libraryPlaylist([ref('a')], lib.port, { pageSize: 3 })
    expect(ids(list)).toEqual(['a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6'])
    expect(queries(lib).map((q) => [q.albumId, q.first, q.after])).toEqual([
      ['a', 3, undefined],
      ['a', 3, 'a2'],
      ['a', 3, 'a5'],
    ])
  })

  it('mixes photos and videos in album order, leaving out what does not play', async () => {
    const lib = fakeLibrary({
      albums: [fakeAlbum('a', [photo('p1'), video('v1', 30), video('long', 600), photo('p2'), video('slomo', 5, ['highFrameRate']), video('v2', 3)])],
    })
    const list = await libraryPlaylist([ref('a')], lib.port, { pageSize: 2 })
    expect(list.map((e) => [e.id, e.kind])).toEqual([
      ['lib:p1', 'photo'],
      ['lib:v1', 'video'],
      ['lib:p2', 'photo'],
      ['lib:v2', 'video'],
    ])
  })

  it('several albums play one after the other, and a photo in two albums plays once', async () => {
    const lib = fakeLibrary({ albums: [fakeAlbum('a', [photo('x'), photo('a1')]), fakeAlbum('b', [photo('b1'), photo('x')])] })
    expect(ids(await libraryPlaylist([ref('a'), ref('b')], lib.port))).toEqual(['x', 'a1', 'b1'])
  })

  it('a missing album (deleted, or chosen on another device with no match) is skipped; the others play', async () => {
    const lib = fakeLibrary({ albums: [fakeAlbum('b', [photo('b1')])] })
    expect(ids(await libraryPlaylist([ref('gone', 'Deleted'), ref('b')], lib.port))).toEqual(['b1'])
  })

  it('matches by id only by default; with matchByTitle (references from another device, #344) by title and type too', async () => {
    const lib = fakeLibrary({ albums: [fakeAlbum('here-id', [photo('h1')], { title: 'Summer' })] })
    expect(await libraryPlaylist([ref('there-id', 'Summer')], lib.port)).toEqual([])
    expect(ids(await libraryPlaylist([ref('there-id', 'Summer')], lib.port, { matchByTitle: true }))).toEqual(['h1'])
  })

  it('an album deleted while it is read (expo-media-library then reads the WHOLE library for its id) plays nothing: the album list is checked again after the read', async () => {
    const lib = fakeLibrary({
      albums: [fakeAlbum('doomed', [photo('d1')]), fakeAlbum('ok', [photo('o1'), photo('shared')])],
      unfiled: [photo('private-screenshot'), photo('shared')],
    })
    const original = lib.port.getAssets
    lib.port.getAssets = async (q) => {
      // Deleted on another device, applied by iCloud just as its read starts.
      if (q.albumId === 'doomed') lib.albums = lib.albums.filter((a) => a.id !== 'doomed')
      return original(q)
    }
    const list = await libraryPlaylist([ref('doomed'), ref('ok')], lib.port)
    // The fake, like PhotoKit, answered the whole library for the gone id...
    expect(queries(lib).some((q) => q.albumId === 'doomed')).toBe(true)
    // ...and none of it plays; the photo the remaining album also holds still does.
    expect(ids(list).sort()).toEqual(['o1', 'shared'])
    expect(ids(list)).not.toContain('private-screenshot')
    expect(lib.count('getAlbums')).toBe(2)
  })

  it('when the album list cannot be read again after the read, it throws (the feed then keeps the list it had)', async () => {
    const lib = fakeLibrary({ albums: [fakeAlbum('a', [photo('a1')])] })
    const original = lib.port.getAlbums
    let n = 0
    lib.port.getAlbums = async () => {
      n += 1
      if (n === 2) throw new Error('albums failed')
      return original()
    }
    await expect(libraryPlaylist([ref('a')], lib.port)).rejects.toThrow('albums failed')
  })

  it('Selected Photos access needs no second check (no album id is read)', async () => {
    const lib = fakeLibrary({ permission: LIMITED, selected: [photo('sel1')] })
    expect(ids(await libraryPlaylist([SELECTED_PHOTOS_REF], lib.port))).toEqual(['sel1'])
    expect(lib.count('getAlbums')).toBe(0)
  })

  it('reports albums renamed in Photos (by id), so the stored titles can be refreshed', async () => {
    const lib = fakeLibrary({ albums: [fakeAlbum('a', [photo('a1')], { title: 'Summer 2026' }), fakeAlbum('b', [photo('b1')], { title: 'Kids' })] })
    const onRenamed = vi.fn()
    await libraryPlaylist([ref('a', 'Summer'), ref('b', 'Kids')], lib.port, { onRenamed })
    expect(onRenamed).toHaveBeenCalledWith({ a: 'Summer 2026' })
    onRenamed.mockClear()
    await libraryPlaylist([ref('a', 'Summer 2026'), ref('b', 'Kids')], lib.port, { onRenamed })
    expect(onRenamed).not.toHaveBeenCalled()
  })

  it('an album whose read fails is left out, and a page that fails keeps what was read before it', async () => {
    const lib = fakeLibrary({ albums: [fakeAlbum('bad', [photo('x1')]), fakeAlbum('ok', photos('o', 5))] })
    lib.failing.add('bad')
    expect(ids(await libraryPlaylist([ref('bad'), ref('ok')], lib.port, { pageSize: 2 }))).toEqual(['o0', 'o1', 'o2', 'o3', 'o4'])

    // The second page of an album fails: the first page still plays.
    const lib2 = fakeLibrary({ albums: [fakeAlbum('a', photos('a', 5))] })
    const original = lib2.port.getAssets
    lib2.port.getAssets = async (q) => {
      if (q.after !== undefined) throw new Error('page failed')
      return original(q)
    }
    expect(ids(await libraryPlaylist([ref('a')], lib2.port, { pageSize: 2 }))).toEqual(['a0', 'a1'])
  })

  it('a failing album list reads as nothing, never an error', async () => {
    const lib = fakeLibrary({ albums: [fakeAlbum('a', [photo('a1')])] })
    lib.albumsFail = true
    expect(await libraryPlaylist([ref('a')], lib.port)).toEqual([])
  })

  it('caps the whole list and shares it fairly: a huge album cannot crowd out a small one, and what a small one leaves goes to the next', async () => {
    const lib = fakeLibrary({ albums: [fakeAlbum('small', photos('s', 2)), fakeAlbum('huge', photos('h', 500)), fakeAlbum('mid', photos('m', 50))] })
    const list = await libraryPlaylist([ref('small'), ref('huge'), ref('mid')], lib.port, { pageSize: 20, maxEntries: 60 })
    expect(list).toHaveLength(60)
    const count = (p: string) => ids(list).filter((id) => id.startsWith(p)).length
    // small: 2 of its share of 20; huge: half of the 58 left; mid: the rest.
    expect([count('s'), count('h'), count('m')]).toEqual([2, 29, 29])
  })

  it('stops reading an album after MAX_PAGES_PER_ALBUM pages (an album of long videos only)', async () => {
    const longs = Array.from({ length: 50 }, (_, i) => video(`l${i}`, 999))
    const lib = fakeLibrary({ albums: [fakeAlbum('a', longs)] })
    expect(await libraryPlaylist([ref('a')], lib.port, { pageSize: 1 })).toEqual([])
    expect(queries(lib)).toHaveLength(MAX_PAGES_PER_ALBUM)
  })

  it('never asks for access: undetermined or denied reads no album', async () => {
    for (const permission of [UNDETERMINED, DENIED]) {
      const lib = fakeLibrary({ permission, albums: [fakeAlbum('a', [photo('a1')])] })
      expect(await libraryPlaylist([ref('a')], lib.port)).toEqual([])
      expect(lib.count('requestPermissions')).toBe(0)
      expect(lib.count('getAlbums') + lib.count('getAssets')).toBe(0)
    }
  })

  it('Selected Photos access: only the Selected photos album plays (iOS lists no albums then)', async () => {
    const lib = fakeLibrary({ permission: LIMITED, albums: [fakeAlbum('a', [photo('a1')])], selected: [photo('sel1'), video('sel2', 4)] })
    expect(ids(await libraryPlaylist([ref('a'), SELECTED_PHOTOS_REF], lib.port))).toEqual(['sel1', 'sel2'])
    expect(queries(lib).map((q) => q.albumId)).toEqual([null])
    expect(lib.count('getAlbums')).toBe(0)

    const lib2 = fakeLibrary({ permission: LIMITED, albums: [fakeAlbum('a', [photo('a1')])], selected: [photo('sel1')] })
    expect(await libraryPlaylist([ref('a')], lib2.port)).toEqual([])
  })

  it('full access: the Selected photos album plays nothing (it would be the whole library)', async () => {
    const lib = fakeLibrary({ albums: [fakeAlbum('a', [photo('a1')])], selected: [photo('sel1')] })
    expect(ids(await libraryPlaylist([SELECTED_PHOTOS_REF, ref('a')], lib.port))).toEqual(['a1'])
    expect(await libraryPlaylist([SELECTED_PHOTOS_REF], fakeLibrary({ selected: [photo('s')] }).port)).toEqual([])
  })
})

describe('sameEntries', () => {
  it('compares ids, kinds, lengths and uris in order', () => {
    const a = [libraryEntryOf(photo('1'))!, libraryEntryOf(video('2', 5))!]
    expect(sameEntries(a, a.map((e) => ({ ...e })))).toBe(true)
    expect(sameEntries(a, [a[1], a[0]])).toBe(false)
    expect(sameEntries(a, [a[0]])).toBe(false)
    expect(sameEntries(a, [a[0], { ...a[1], durationSeconds: 6 }])).toBe(false)
  })
})

describe('createLibraryFeed', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const entriesOf = (...names: string[]) => names.map((n) => libraryEntryOf(photo(n))!)

  function feed(refs: LibraryAlbumRef[], results: PlaylistEntry[][]) {
    const load = vi.fn(async () => results.length > 1 ? results.shift()! : results[0])
    const onEntries = vi.fn()
    const f = createLibraryFeed({ refs, load, onEntries, now: () => Date.now() })
    return { f, load, onEntries }
  }

  it('no albums chosen: never reads, never arms a timer', async () => {
    const { f, load } = feed([], [[]])
    f.start()
    f.foreground()
    await vi.advanceTimersByTimeAsync(LIBRARY_REFRESH_MS * 3)
    expect(load).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reads at start, then every LIBRARY_REFRESH_MS, and reports only a changed list', async () => {
    const { f, load, onEntries } = feed([ref('a')], [entriesOf('1'), entriesOf('1'), entriesOf('1', '2')])
    f.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(load).toHaveBeenCalledTimes(1)
    expect(onEntries).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(LIBRARY_REFRESH_MS)
    expect(load).toHaveBeenCalledTimes(2)
    expect(onEntries).toHaveBeenCalledTimes(1) // same list: nothing to tell
    await vi.advanceTimersByTimeAsync(LIBRARY_REFRESH_MS)
    expect(load).toHaveBeenCalledTimes(3)
    expect(onEntries).toHaveBeenCalledTimes(2)
    expect(ids(onEntries.mock.calls[1][0])).toEqual(['1', '2'])
    expect(vi.getTimerCount()).toBe(1)
    f.stop()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reads again on return to the foreground, but not twice within LIBRARY_FOREGROUND_GAP_MS', async () => {
    const { f, load } = feed([ref('a')], [entriesOf('1')])
    f.start()
    await vi.advanceTimersByTimeAsync(0)
    f.foreground()
    await vi.advanceTimersByTimeAsync(0)
    expect(load).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(LIBRARY_FOREGROUND_GAP_MS)
    f.foreground()
    await vi.advanceTimersByTimeAsync(0)
    expect(load).toHaveBeenCalledTimes(2)
    // The timer started over from that read.
    await vi.advanceTimersByTimeAsync(LIBRARY_REFRESH_MS - 1)
    expect(load).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(load).toHaveBeenCalledTimes(3)
    f.stop()
  })

  it('a failing read keeps the last list and keeps the timer', async () => {
    const onEntries = vi.fn()
    let n = 0
    const f = createLibraryFeed({
      refs: [ref('a')],
      load: async () => {
        n += 1
        if (n === 2) throw new Error('read failed')
        return entriesOf('1')
      },
      onEntries,
    })
    f.start()
    await vi.advanceTimersByTimeAsync(LIBRARY_REFRESH_MS * 2)
    expect(n).toBe(3)
    expect(onEntries).toHaveBeenCalledTimes(1)
    f.stop()
  })

  it('onSettled follows every read, changed or not, failed or not', async () => {
    const onSettled = vi.fn()
    let n = 0
    const f = createLibraryFeed({
      refs: [ref('a')],
      load: async () => {
        n += 1
        if (n === 2) throw new Error('read failed')
        return entriesOf('1')
      },
      onEntries: vi.fn(),
      onSettled,
    })
    f.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(onSettled).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(LIBRARY_REFRESH_MS * 2)
    expect(onSettled).toHaveBeenCalledTimes(3)
    f.stop()
  })

  it('a read still running when it stops is ignored', async () => {
    let resolve: (v: PlaylistEntry[]) => void = () => {}
    const onEntries = vi.fn()
    const f = createLibraryFeed({ refs: [ref('a')], load: () => new Promise((r) => (resolve = r)), onEntries })
    f.start()
    f.stop()
    resolve(entriesOf('1'))
    await vi.advanceTimersByTimeAsync(LIBRARY_REFRESH_MS * 2)
    expect(onEntries).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})
