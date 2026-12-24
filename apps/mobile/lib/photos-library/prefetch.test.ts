/**
 * Prefetch one ahead for Photos library videos (docs/specs/photos-library-albums.md):
 * one fetch at a time, a file uri when it is ready, and a failure or a timeout
 * that marks the video failed instead of waiting for it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_PREFETCHED_URIS, VIDEO_PREFETCH_TIMEOUT_MS, createLibraryPrefetcher, isAppCacheCopy } from './prefetch'
import { libraryEntryOf } from './playlist'
import { photo, video } from './testing/fake-port'
import type { PlaylistEntry } from '../screensaver/playlist'

const libVideo = (id: string) => libraryEntryOf(video(id, 10))!
const libPhoto = (id: string) => libraryEntryOf(photo(id))!
const imported: PlaylistEntry = { id: 'imp', fileName: 'imp.mov', caption: null, kind: 'video', durationSeconds: 5 }

interface Pending {
  assetId: string
  resolve: (uri: string | null) => void
  reject: (e: Error) => void
}

function setup() {
  const pending: Pending[] = []
  const getLocalUri = vi.fn(
    (assetId: string) =>
      new Promise<string | null>((resolve, reject) => {
        pending.push({ assetId, resolve, reject })
      })
  )
  const onReady = vi.fn()
  const onFailed = vi.fn()
  const p = createLibraryPrefetcher({ getLocalUri, onReady, onFailed })
  return { p, pending, getLocalUri, onReady, onFailed }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('createLibraryPrefetcher', () => {
  it('a library photo needs no fetch: its ph:// uri shows at once', () => {
    const { p, getLocalUri } = setup()
    expect(p.uriOf(libPhoto('p1'))).toBe('ph://p1/L0/001')
    expect(p.prefetch(libPhoto('p1'))).toBe(false)
    expect(getLocalUri).not.toHaveBeenCalled()
  })

  it('an imported entry is not its business', () => {
    const { p } = setup()
    expect(p.uriOf(imported)).toBeNull()
    expect(p.prefetch(imported)).toBe(false)
  })

  it('a library video has no uri until its file is fetched (downloaded from iCloud when it has to be), then has the file', async () => {
    const { p, pending, getLocalUri, onReady } = setup()
    const v = libVideo('v1')
    expect(p.uriOf(v)).toBeNull()
    expect(p.prefetch(v)).toBe(true)
    expect(getLocalUri).toHaveBeenCalledWith('v1')
    pending[0].resolve('file:///library/v1.mov')
    await vi.advanceTimersByTimeAsync(0)
    expect(onReady).toHaveBeenCalledWith('lib:v1')
    expect(p.uriOf(v)).toBe('file:///library/v1.mov')
    // Ready: asking again starts nothing.
    expect(p.prefetch(v)).toBe(true)
    expect(getLocalUri).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('one request at a time: another video is answered "not now" (the slideshow plays past it), and asked again when the first settles', async () => {
    const { p, pending, getLocalUri } = setup()
    expect(p.prefetch(libVideo('v1'))).toBe(true)
    // The one being fetched is still "being fetched"; a different one is not, so nothing waits on it.
    expect(p.prefetch(libVideo('v1'))).toBe(true)
    expect(p.prefetch(libVideo('v2'))).toBe(false)
    expect(getLocalUri).toHaveBeenCalledTimes(1)
    pending[0].resolve('file:///v1.mov')
    await vi.advanceTimersByTimeAsync(0)
    expect(p.prefetch(libVideo('v2'))).toBe(true)
    expect(getLocalUri).toHaveBeenCalledTimes(2)
  })

  it('a video turned away while a request ran gets onIdle when it ends, so the slideshow asks again', async () => {
    const onIdle = vi.fn()
    const pending: Pending[] = []
    const p = createLibraryPrefetcher({
      getLocalUri: (assetId) => new Promise((resolve, reject) => pending.push({ assetId, resolve, reject })),
      onReady: vi.fn(),
      onFailed: vi.fn(),
      onIdle,
    })
    p.prefetch(libVideo('v1'))
    p.prefetch(libVideo('v2'))
    pending[0].resolve('file:///v1.mov')
    await vi.advanceTimersByTimeAsync(0)
    expect(onIdle).toHaveBeenCalledTimes(1)
  })

  it('a failed download is skipped: marked failed, reported, never fetched again', async () => {
    const { p, pending, getLocalUri, onFailed, onReady } = setup()
    const v = libVideo('v1')
    p.prefetch(v)
    pending[0].reject(new Error('network'))
    await vi.advanceTimersByTimeAsync(0)
    expect(onFailed).toHaveBeenCalledWith('lib:v1')
    expect(onReady).not.toHaveBeenCalled()
    expect(p.uriOf(v)).toBeNull()
    expect(p.prefetch(v)).toBe(false)
    expect(getLocalUri).toHaveBeenCalledTimes(1)
  })

  it('no file (null or empty) counts as a failure', async () => {
    const { p, pending, onFailed } = setup()
    p.prefetch(libVideo('v1'))
    pending[0].resolve('')
    await vi.advanceTimersByTimeAsync(0)
    expect(onFailed).toHaveBeenCalledWith('lib:v1')
  })

  it('a download that takes longer than the timeout is given up (no hang); no new request starts until it answers, so downloads never pile up', async () => {
    const onIdle = vi.fn()
    const pending: Pending[] = []
    const getLocalUri = vi.fn((assetId: string) => new Promise<string | null>((resolve, reject) => pending.push({ assetId, resolve, reject })))
    const onReady = vi.fn()
    const onFailed = vi.fn()
    const p = createLibraryPrefetcher({ getLocalUri, onReady, onFailed, onIdle })
    const v = libVideo('slow')
    p.prefetch(v)
    await vi.advanceTimersByTimeAsync(VIDEO_PREFETCH_TIMEOUT_MS - 1)
    expect(onFailed).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(onFailed).toHaveBeenCalledWith('lib:slow')
    // The native request may still be downloading: the next video waits for it, and nothing waits on the slideshow side.
    expect(p.prefetch(libVideo('next'))).toBe(false)
    await vi.advanceTimersByTimeAsync(VIDEO_PREFETCH_TIMEOUT_MS * 3)
    expect(getLocalUri).toHaveBeenCalledTimes(1)
    // The late answer is ignored for the given-up video, and frees the way.
    pending[0].resolve('file:///late.mov')
    await vi.advanceTimersByTimeAsync(0)
    expect(onReady).not.toHaveBeenCalled()
    expect(p.uriOf(v)).toBeNull()
    expect(onIdle).toHaveBeenCalledTimes(1)
    expect(p.prefetch(libVideo('next'))).toBe(true)
    expect(getLocalUri).toHaveBeenCalledTimes(2)
  })

  it('a copy that expo-media-library exported into the app cache is never played, and is deleted', async () => {
    const discard = vi.fn()
    const onFailed = vi.fn()
    const onReady = vi.fn()
    const copy = 'file:///var/mobile/Containers/Data/Application/ABC/Library/Caches/MediaLibrary/slowMoVideo-12.mov'
    const p = createLibraryPrefetcher({ getLocalUri: async () => copy, onReady, onFailed, discard })
    const v = libVideo('composed')
    p.prefetch(v)
    await vi.advanceTimersByTimeAsync(0)
    expect(discard).toHaveBeenCalledWith(copy)
    expect(onFailed).toHaveBeenCalledWith('lib:composed')
    expect(onReady).not.toHaveBeenCalled()
    expect(p.uriOf(v)).toBeNull()
  })

  it('a getLocalUri that throws at once is a failure, not an exception', async () => {
    const onFailed = vi.fn()
    const p = createLibraryPrefetcher({
      getLocalUri: () => {
        throw new Error('module missing')
      },
      onReady: vi.fn(),
      onFailed,
    })
    expect(p.prefetch(libVideo('v1'))).toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(onFailed).toHaveBeenCalledWith('lib:v1')
  })

  it('stop releases the timer and ignores the answer still on its way', async () => {
    const { p, pending, onReady, onFailed } = setup()
    p.prefetch(libVideo('v1'))
    expect(vi.getTimerCount()).toBe(1)
    p.stop()
    expect(vi.getTimerCount()).toBe(0)
    pending[0].resolve('file:///v1.mov')
    await vi.advanceTimersByTimeAsync(VIDEO_PREFETCH_TIMEOUT_MS)
    expect(onReady).not.toHaveBeenCalled()
    expect(onFailed).not.toHaveBeenCalled()
  })

  it(`remembers at most ${MAX_PREFETCHED_URIS} file uris (the oldest go)`, async () => {
    const p = createLibraryPrefetcher({ getLocalUri: async (id) => `file:///${id}.mov`, onReady: vi.fn(), onFailed: vi.fn() })
    for (let i = 0; i <= MAX_PREFETCHED_URIS; i++) {
      p.prefetch(libVideo(`v${i}`))
      await vi.advanceTimersByTimeAsync(0)
    }
    expect(p.uriOf(libVideo('v0'))).toBeNull()
    expect(p.uriOf(libVideo(`v${MAX_PREFETCHED_URIS}`))).toBe(`file:///v${MAX_PREFETCHED_URIS}.mov`)
  })

  it('an Android library video (a file uri already) needs no fetch', () => {
    const { p, getLocalUri } = setup()
    const v: PlaylistEntry = { ...libVideo('a1'), assetUri: 'file:///sdcard/a1.mp4' }
    expect(p.uriOf(v)).toBe('file:///sdcard/a1.mp4')
    expect(p.prefetch(v)).toBe(false)
    expect(getLocalUri).not.toHaveBeenCalled()
  })
})

describe('isAppCacheCopy', () => {
  it('spots a file in the app cache (an exported copy) and leaves the library files alone', () => {
    expect(isAppCacheCopy('/var/mobile/Containers/Data/Application/ABC/Library/Caches/MediaLibrary/slowMoVideo-1.mov')).toBe(true)
    expect(isAppCacheCopy('file:///private/var/mobile/Containers/Data/Application/ABC/Library/Caches/other/x.mov')).toBe(true)
    expect(isAppCacheCopy('file:///var/mobile/Media/DCIM/100APPLE/IMG_0001.MOV')).toBe(false)
    expect(isAppCacheCopy('file:///var/mobile/Media/PhotoData/CPLAssets/group1/ABC.MOV')).toBe(false)
    expect(isAppCacheCopy('file:///x/%E0%A4%A.mov')).toBe(false)
  })
})
