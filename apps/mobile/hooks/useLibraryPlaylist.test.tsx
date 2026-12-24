// @vitest-environment jsdom
/**
 * The screensaver playlist hooks with albums from the Photos library
 * (docs/specs/photos-library-albums.md): with none chosen nothing about the
 * library runs and the imported playlist is exactly what it was; with some
 * chosen they are read when the screensaver starts, merged after the imported
 * photos, read again on return to the foreground, and released on unmount.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { mount } from '../components/testing/mount'
import { SCREENSAVER_DEFAULTS, type ScreensaverSettings } from '../lib/screensaver/settings'
import type { PlaylistEntry } from '../lib/screensaver/playlist'
import type { LibraryAlbumRef } from '../lib/photos-library/albums'
import { LIBRARY_FOREGROUND_GAP_MS } from '../lib/photos-library/playlist'
import { fakeLibrary, photo, type FakeLibrary } from '../lib/photos-library/testing/fake-port'

const h = vi.hoisted(() => ({
  lib: null as FakeLibrary | null,
  appState: [] as ((s: string) => void)[],
  media: [] as unknown[],
  albums: [] as unknown[],
  renamed: vi.fn(async (..._args: unknown[]) => true),
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../components/testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    AppState: {
      currentState: 'active',
      addEventListener: (_: string, fn: (s: string) => void) => {
        h.appState.push(fn)
        return { remove: () => void h.appState.splice(h.appState.indexOf(fn), 1) }
      },
    },
  }
})
// The real port is replaced by the fake one, so a test sees every call the hooks make to the library.
vi.mock('../lib/photos-library/native', () => ({
  get libraryPort() {
    return h.lib!.port
  },
}))
vi.mock('../lib/db/client', () => ({ getDb: async () => ({ fake: 'driver' }) }))
vi.mock('../lib/screensaver/persist', () => ({ refreshLibraryAlbumTitles: (...args: unknown[]) => h.renamed(...args) }))
vi.mock('./queries/usePhotosQuery', () => ({
  ALL_PHOTOS: 'all',
  useAlbumsQuery: () => ({ albums: h.albums, loading: false }),
  useMediaQuery: () => ({ media: h.media, loading: false }),
}))

const { useScreensaverPlaylist, mergeEntries } = await import('./useScreensaverPlaylist')
const { LIBRARY_FIRST_READ_WAIT_MS } = await import('./useLibraryPlaylist')
const { Platform } = await import('react-native')

const ref = (id: string, title = `Album ${id}`): LibraryAlbumRef => ({ kind: 'library', id, title, type: 'album' })
const mediaRow = (id: string, albumId: string) => ({ id, album_id: albumId, file_name: `${id}.jpg`, caption: null, type: 'photo', duration_seconds: null })

let seen: PlaylistEntry[][] = []
function Probe({ settings }: { settings: ScreensaverSettings }) {
  const { entries } = useScreensaverPlaylist(settings)
  seen.push(entries as PlaylistEntry[])
  return null
}

async function settle() {
  for (let i = 0; i < 6; i++) await act(async () => {})
}

beforeEach(() => {
  seen = []
  h.renamed.mockClear()
  h.appState.length = 0
  h.lib = fakeLibrary({ albums: [{ id: 'lib-a', title: 'Album lib-a', type: 'album', assets: [photo('x1'), photo('x2')] }] })
  h.albums = [{ id: 'imp', is_screensaver: true }]
  h.media = [mediaRow('m1', 'imp'), mediaRow('m2', 'imp')]
})
afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('no library albums chosen', () => {
  it('reads nothing from the library, listens to nothing, and plays the imported photos exactly as before', async () => {
    const m = mount(createElement(Probe, { settings: { ...SCREENSAVER_DEFAULTS, source: 'photos' } }))
    await settle()
    expect(h.lib!.calls).toEqual([])
    expect(h.appState).toHaveLength(0)
    const last = seen[seen.length - 1]
    expect(last.map((e) => e.id)).toEqual(['m1', 'm2'])
    expect(last.every((e) => e.assetId === undefined)).toBe(true)
    // The same list object on every render: the slideshow is never handed a new playlist.
    expect(new Set(seen).size).toBe(1)
    m.unmount()
  })

  it('mergeEntries hands back the imported list itself when there is nothing from the library', () => {
    const imported = [{ id: 'm1', fileName: 'm1.jpg', caption: null, kind: 'photo' as const, durationSeconds: null }]
    expect(mergeEntries(imported, [])).toBe(imported)
    expect(mergeEntries([], [])).toEqual([])
  })
})

describe('library albums chosen', () => {
  it('reads them when the screensaver starts and plays them after the imported photos', async () => {
    const m = mount(createElement(Probe, { settings: { ...SCREENSAVER_DEFAULTS, source: 'photos', libraryAlbums: [ref('lib-a')] } }))
    await settle()
    expect(h.lib!.count('requestPermissions')).toBe(0)
    expect(seen[seen.length - 1].map((e) => e.id)).toEqual(['m1', 'm2', 'lib:x1', 'lib:x2'])
    m.unmount()
  })

  it('reads again on return to the foreground (not within the gap), and stops listening on unmount', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    const m = mount(createElement(Probe, { settings: { ...SCREENSAVER_DEFAULTS, source: 'photos', libraryAlbums: [ref('lib-a')] } }))
    await settle()
    const reads = () => h.lib!.count('getAssets')
    expect(reads()).toBe(1)
    h.lib!.albums[0].assets.unshift(photo('new'))
    vi.setSystemTime(Date.now() + LIBRARY_FOREGROUND_GAP_MS)
    await act(async () => h.appState.forEach((fn) => fn('background')))
    await act(async () => h.appState.forEach((fn) => fn('active')))
    await settle()
    expect(reads()).toBe(2)
    expect(seen[seen.length - 1].map((e) => e.id)).toEqual(['m1', 'm2', 'lib:new', 'lib:x1', 'lib:x2'])
    m.unmount()
    expect(h.appState).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('the first playlist holds both parts: nothing is handed on until the first library read is done (so a resume can land on a library slide)', async () => {
    let release: () => void = () => {}
    const original = h.lib!.port.getAssets
    h.lib!.port.getAssets = (q) => new Promise((resolve) => (release = () => resolve(original(q))))
    const m = mount(createElement(Probe, { settings: { ...SCREENSAVER_DEFAULTS, source: 'photos', libraryAlbums: [ref('lib-a')] } }))
    await settle()
    expect(seen.every((list) => list.length === 0)).toBe(true)
    await act(async () => release())
    await settle()
    expect(seen.filter((list) => list.length > 0)[0].map((e) => e.id)).toEqual(['m1', 'm2', 'lib:x1', 'lib:x2'])
    m.unmount()
  })

  it('a first read that never answers holds the imported photos back for LIBRARY_FIRST_READ_WAIT_MS at most', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    h.lib!.port.getAssets = () => new Promise(() => {})
    const m = mount(createElement(Probe, { settings: { ...SCREENSAVER_DEFAULTS, source: 'photos', libraryAlbums: [ref('lib-a')] } }))
    await settle()
    expect(seen[seen.length - 1]).toEqual([])
    await act(async () => vi.advanceTimersByTime(LIBRARY_FIRST_READ_WAIT_MS))
    expect(seen[seen.length - 1].map((e) => e.id)).toEqual(['m1', 'm2'])
    m.unmount()
  })

  it('an album renamed in Photos has its stored title refreshed, without reading the library again', async () => {
    h.lib!.albums[0].title = 'Summer 2026'
    const m = mount(createElement(Probe, { settings: { ...SCREENSAVER_DEFAULTS, source: 'photos', libraryAlbums: [ref('lib-a', 'Summer')] } }))
    await settle()
    expect(h.renamed).toHaveBeenCalledWith({ fake: 'driver' }, { 'lib-a': 'Summer 2026' })
    const reads = h.lib!.count('getAssets')
    // The settings come back with the new title: same albums, so the feed is not started over.
    m.rerender(createElement(Probe, { settings: { ...SCREENSAVER_DEFAULTS, source: 'photos', libraryAlbums: [ref('lib-a', 'Summer 2026')] } }))
    await settle()
    expect(h.lib!.count('getAssets')).toBe(reads)
    m.unmount()
  })

  it('Android: the feature is not offered, so nothing is read even with albums in the settings', async () => {
    const os = Platform.OS
    ;(Platform as { OS: string }).OS = 'android'
    try {
      const m = mount(createElement(Probe, { settings: { ...SCREENSAVER_DEFAULTS, source: 'photos', libraryAlbums: [ref('lib-a')] } }))
      await settle()
      expect(h.lib!.calls).toEqual([])
      expect(seen[seen.length - 1].map((e) => e.id)).toEqual(['m1', 'm2'])
      m.unmount()
    } finally {
      ;(Platform as { OS: string }).OS = os
    }
  })
})
