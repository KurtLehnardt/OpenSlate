/**
 * Prefetch one ahead in the slideshow (docs/specs/photos-library-albums.md),
 * wired the way hooks/useSlideshow wires it: the slideshow asks the library
 * prefetcher for the slide after the one on screen, plays past a video whose file
 * is not there yet, shows it once it is, and skips one whose download failed or
 * timed out. Imported photos and library photos never wait for anything.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSlideshow, type Slideshow } from './slideshow'
import type { PlaylistEntry } from './playlist'
import { VIDEO_PREFETCH_TIMEOUT_MS, createLibraryPrefetcher, type LibraryPrefetcher } from '../photos-library/prefetch'
import { libraryEntryOf } from '../photos-library/playlist'
import { photo, video } from '../photos-library/testing/fake-port'

const imported = (id: string): PlaylistEntry => ({ id, fileName: `${id}.jpg`, caption: null, kind: 'photo', durationSeconds: null })
const libPhoto = (id: string) => libraryEntryOf(photo(id))!
const libVideo = (id: string, seconds = 5) => libraryEntryOf(video(id, seconds))!

interface Pending {
  assetId: string
  resolve: (uri: string | null) => void
  reject: (e: Error) => void
}

const INTERVAL = 10_000

function setup() {
  const pending: Pending[] = []
  const getLocalUri = vi.fn((assetId: string) => new Promise<string | null>((resolve, reject) => pending.push({ assetId, resolve, reject })))
  const ref: { store: Slideshow | null } = { store: null }
  const prefetcher: LibraryPrefetcher = createLibraryPrefetcher({
    getLocalUri,
    onReady: () => ref.store?.refreshFiles(),
    onFailed: (id) => ref.store?.reportFailed(id),
    onIdle: () => ref.store?.refreshFiles(),
  })
  const store = createSlideshow(
    {
      resolveUri: (e) => (e.assetId !== undefined ? prefetcher.uriOf(e) : `file:///photos/${e.fileName}`),
      prefetch: prefetcher.prefetch,
    },
    INTERVAL
  )
  ref.store = store
  return { store, prefetcher, pending, getLocalUri }
}

const cur = (s: Slideshow) => s.getSnapshot().current?.id ?? null
const nxt = (s: Slideshow) => s.getSnapshot().next?.id ?? null

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('prefetch one ahead', () => {
  it('while a photo shows, the library video after it is fetched; once ready it is the next slide and plays from its file', async () => {
    const { store, pending, getLocalUri } = setup()
    store.setEntries([libPhoto('p1'), libVideo('v1'), imported('i1')])
    store.start()
    expect(cur(store)).toBe('lib:p1')
    expect(store.getSnapshot().current?.uri).toBe('ph://p1/L0/001')
    // The video has no file yet: the slideshow prepares the slide after it and fetches the video.
    expect(nxt(store)).toBe('i1')
    expect(getLocalUri).toHaveBeenCalledWith('v1')
    pending[0].resolve('file:///library/v1.mov')
    await vi.advanceTimersByTimeAsync(0)
    expect(nxt(store)).toBe('lib:v1')
    expect(store.getSnapshot().next?.uri).toBe('file:///library/v1.mov')
    await vi.advanceTimersByTimeAsync(INTERVAL)
    expect(cur(store)).toBe('lib:v1')
    expect(store.getSnapshot().current?.kind).toBe('video')
  })

  it('fetches only one ahead: nothing further is asked for while the next slide can play', () => {
    const { store, getLocalUri } = setup()
    store.setEntries([libPhoto('p1'), libPhoto('p2'), libVideo('v1'), libVideo('v2')])
    store.start()
    expect(getLocalUri).not.toHaveBeenCalled()
    vi.advanceTimersByTime(INTERVAL)
    expect(cur(store)).toBe('lib:p2')
    expect(getLocalUri.mock.calls.map((c) => c[0])).toEqual(['v1'])
  })

  it('a slow download never holds the slideshow: it plays past the video, which plays on a later pass once fetched', async () => {
    const { store, pending } = setup()
    store.setEntries([libPhoto('p1'), libVideo('v1'), libPhoto('p2')])
    store.start()
    await vi.advanceTimersByTimeAsync(INTERVAL)
    expect(cur(store)).toBe('lib:p2')
    pending[0].resolve('file:///library/v1.mov')
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(INTERVAL)
    expect(cur(store)).toBe('lib:p1')
    expect(nxt(store)).toBe('lib:v1')
    await vi.advanceTimersByTimeAsync(INTERVAL)
    expect(cur(store)).toBe('lib:v1')
  })

  it('a failed download is skipped for the rest of the showing, and the one after it is fetched instead', async () => {
    const { store, pending, getLocalUri } = setup()
    store.setEntries([libPhoto('p1'), libVideo('bad'), libVideo('good'), libPhoto('p2')])
    store.start()
    pending[0].reject(new Error('iCloud download failed'))
    await vi.advanceTimersByTimeAsync(0)
    expect(getLocalUri.mock.calls.map((c) => c[0])).toEqual(['bad', 'good'])
    pending[1].resolve('file:///library/good.mov')
    await vi.advanceTimersByTimeAsync(0)
    expect(nxt(store)).toBe('lib:good')
    // A whole pass later the failed one is still skipped and never fetched again.
    for (let i = 0; i < 6; i++) {
      await vi.advanceTimersByTimeAsync(INTERVAL)
      store.reportVideoEnded(cur(store) ?? '')
      await vi.advanceTimersByTimeAsync(0)
      expect(cur(store)).not.toBe('lib:bad')
    }
    expect(getLocalUri.mock.calls.filter((c) => c[0] === 'bad')).toHaveLength(1)
  })

  it('a download that times out is skipped the same way (no hang); the next video is fetched once the stuck request has answered', async () => {
    const { store, pending, getLocalUri } = setup()
    store.setEntries([libPhoto('p1'), libVideo('stuck'), libVideo('v2'), libPhoto('p2')])
    store.start()
    expect(getLocalUri).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(VIDEO_PREFETCH_TIMEOUT_MS)
    // Skipped for this showing; the slideshow kept going and never waited.
    expect(getLocalUri.mock.calls.map((c) => c[0])).toEqual(['stuck'])
    expect(cur(store)).not.toBeNull()
    // The native request answers at last: nothing piled up meanwhile, and now the next video is fetched.
    pending[0].resolve('file:///library/stuck.mov')
    await vi.advanceTimersByTimeAsync(0)
    expect(getLocalUri.mock.calls.map((c) => c[0])).toEqual(['stuck', 'v2'])
    expect(store.getSnapshot().current?.id).not.toBe('lib:stuck')
  })

  it('after a swipe, a different video is not reported as being fetched: the slideshow plays past it, and fetches it when the earlier request ends', async () => {
    const { store, pending, getLocalUri } = setup()
    store.setEntries([libPhoto('p1'), libVideo('v1'), libPhoto('p2'), libVideo('v2'), libPhoto('p3')])
    store.start()
    expect(getLocalUri.mock.calls.map((c) => c[0])).toEqual(['v1'])
    store.showNext() // p2 (v1 has no file yet)
    expect(cur(store)).toBe('lib:p2')
    // v2 is next in line but cannot be fetched while v1's request runs: p3 is prepared instead of waiting.
    expect(nxt(store)).toBe('lib:p3')
    pending[0].resolve('file:///library/v1.mov')
    await vi.advanceTimersByTimeAsync(0)
    expect(getLocalUri.mock.calls.map((c) => c[0])).toEqual(['v1', 'v2'])
    pending[1].resolve('file:///library/v2.mov')
    await vi.advanceTimersByTimeAsync(0)
    expect(nxt(store)).toBe('lib:v2')
  })

  it('only videos: nothing shows until one is fetched, then it plays (a lone video loops, the next one is fetched)', async () => {
    const { store, pending } = setup()
    store.setEntries([libVideo('v1'), libVideo('v2')])
    store.start()
    expect(cur(store)).toBeNull()
    pending[0].resolve('file:///library/v1.mov')
    await vi.advanceTimersByTimeAsync(0)
    expect(cur(store)).toBe('lib:v1')
    expect(nxt(store)).toBeNull()
    expect(pending.map((p) => p.assetId)).toEqual(['v1', 'v2'])
    pending[1].resolve('file:///library/v2.mov')
    await vi.advanceTimersByTimeAsync(0)
    expect(nxt(store)).toBe('lib:v2')
    // Its interval started when the next slide appeared.
    await vi.advanceTimersByTimeAsync(INTERVAL)
    store.reportVideoEnded('lib:v1')
    await vi.advanceTimersByTimeAsync(0)
    expect(cur(store)).toBe('lib:v2')
  })

  it('with no library entries the prefetcher is never asked for a fetch: imported photos play exactly as before', () => {
    const { store, getLocalUri } = setup()
    store.setEntries([imported('a'), imported('b'), imported('c')])
    store.start()
    for (let i = 0; i < 6; i++) vi.advanceTimersByTime(INTERVAL)
    expect(getLocalUri).not.toHaveBeenCalled()
    expect(cur(store)).toBe('a')
  })

  it('swipes keep working with library slides', async () => {
    const { store, pending } = setup()
    store.setEntries([libPhoto('p1'), libPhoto('p2'), libVideo('v1')])
    store.start()
    store.showNext()
    expect(cur(store)).toBe('lib:p2')
    pending[0].resolve('file:///library/v1.mov')
    await vi.advanceTimersByTimeAsync(0)
    store.showNext()
    expect(cur(store)).toBe('lib:v1')
    store.showPrevious()
    expect(cur(store)).toBe('lib:p2')
  })
})
