/**
 * A fake Photos library for tests (the LibraryPort that lib/photos-library/native.ts
 * gives the app). Albums and their assets are plain data; every call is recorded,
 * so a test can prove what was read, page by page, and that nothing was read at all.
 */
import type { NativeAlbumLike } from '../albums'
import type { AlbumPeek, AssetPage, AssetQuery, LibraryPort, NativeAssetLike, PermissionLike } from '../native'

export interface FakeAlbum extends NativeAlbumLike {
  assets: NativeAssetLike[]
}

export interface FakeLibrary {
  port: LibraryPort
  /** Every call, by method name, with its argument. */
  calls: { method: keyof LibraryPort; arg?: unknown }[]
  /** What getPermissions answers (and requestPermissions, until `onRequest` changes it). */
  permission: PermissionLike
  /** What requestPermissions turns the permission into (iOS's prompt answer). */
  onRequest: PermissionLike | null
  albums: FakeAlbum[]
  /** Every item the app may see with Selected Photos access (albumId null). */
  selected: NativeAssetLike[]
  /** Items in the library that are in no album (screenshots, say): read only when an unknown album id is asked for. */
  unfiled: NativeAssetLike[]
  /** Albums whose reads fail, by id (albumsFail makes getAlbums fail). */
  failing: Set<string>
  /** Throw from getAlbums. */
  albumsFail: boolean
  /** The change listeners (watch). */
  listeners: Set<() => void>
  count: (method: keyof LibraryPort) => number
}

export const photo = (id: string): NativeAssetLike => ({ id, uri: `ph://${id}/L0/001`, mediaType: 'photo', mediaSubtypes: [] })
export const video = (id: string, duration = 10, subtypes: string[] = []): NativeAssetLike => ({
  id,
  uri: `ph://${id}/L0/001`,
  mediaType: 'video',
  mediaSubtypes: subtypes,
  duration,
})

export const FULL: PermissionLike = { status: 'granted', granted: true, canAskAgain: true, accessPrivileges: 'all' }
export const LIMITED: PermissionLike = { status: 'granted', granted: true, canAskAgain: true, accessPrivileges: 'limited' }
export const DENIED: PermissionLike = { status: 'denied', granted: false, canAskAgain: false, accessPrivileges: 'none' }
export const UNDETERMINED: PermissionLike = { status: 'undetermined', granted: false, canAskAgain: true, accessPrivileges: 'none' }

export function fakeLibrary(init: { permission?: PermissionLike; albums?: FakeAlbum[]; selected?: NativeAssetLike[]; unfiled?: NativeAssetLike[] } = {}): FakeLibrary {
  const lib: FakeLibrary = {
    port: null as unknown as LibraryPort,
    calls: [],
    permission: init.permission ?? FULL,
    onRequest: null,
    albums: init.albums ?? [],
    selected: init.selected ?? [],
    unfiled: init.unfiled ?? [],
    failing: new Set(),
    albumsFail: false,
    listeners: new Set(),
    count: (method) => lib.calls.filter((c) => c.method === method).length,
  }
  const record = (method: keyof LibraryPort, arg?: unknown) => lib.calls.push({ method, arg })
  /** Every item in the library: those in no album, then the albums' items (each once). */
  const wholeLibrary = (): NativeAssetLike[] => {
    const out: NativeAssetLike[] = []
    const seen = new Set<string>()
    for (const x of [...lib.unfiled, ...lib.albums.flatMap((a) => a.assets)]) {
      if (seen.has(x.id)) continue
      seen.add(x.id)
      out.push(x)
    }
    return out
  }
  const itemsOf = (albumId: string | null): NativeAssetLike[] => {
    if (albumId === null) return lib.selected
    if (lib.failing.has(albumId)) throw new Error(`album ${albumId} failed`)
    const a = lib.albums.find((x) => x.id === albumId)
    // Like expo-media-library on iOS: an album id that is not found reads ALL assets, with no error.
    return a ? a.assets : wholeLibrary()
  }
  lib.port = {
    async getPermissions() {
      record('getPermissions')
      return lib.permission
    },
    async requestPermissions() {
      record('requestPermissions')
      if (lib.onRequest) lib.permission = lib.onRequest
      return lib.permission
    },
    async presentPermissionsPicker() {
      record('presentPermissionsPicker')
    },
    async getAlbums() {
      record('getAlbums')
      if (lib.albumsFail) throw new Error('albums failed')
      return lib.albums.map(({ assets, ...a }) => ({ ...a, assetCount: a.assetCount ?? assets.length }))
    },
    async getAssets(query: AssetQuery): Promise<AssetPage> {
      record('getAssets', query)
      const items = itemsOf(query.albumId)
      const start = query.after === undefined ? 0 : items.findIndex((x) => x.id === query.after) + 1
      if (query.after !== undefined && start === 0) throw new Error('bad cursor')
      const page = items.slice(start, start + query.first)
      return { assets: page, endCursor: page.length > 0 ? page[page.length - 1].id : (query.after ?? ''), hasNextPage: start + page.length < items.length }
    },
    async getLocalUri(assetId: string) {
      record('getLocalUri', assetId)
      return `file:///library/${assetId}.mov`
    },
    async peek(albumId: string | null): Promise<AlbumPeek> {
      record('peek', albumId)
      const items = itemsOf(albumId)
      return { coverUri: items[0]?.uri ?? null, count: items.length }
    },
    watch(listener: () => void) {
      record('watch')
      lib.listeners.add(listener)
      return { remove: () => void lib.listeners.delete(listener) }
    },
    discardCopy(uri: string) {
      record('discardCopy', uri)
    },
  }
  return lib
}
