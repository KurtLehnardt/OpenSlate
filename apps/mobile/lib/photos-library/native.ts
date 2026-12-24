/**
 * The one file that talks to expo-media-library (PhotoKit on iOS). Everything
 * else gets a `LibraryPort` (this object, or a fake in tests), so the playlist,
 * the permission states and the picker are tested without a device.
 *
 * Read only: nothing here creates, changes or deletes anything in the library,
 * and nothing makes a network request of its own. When iCloud Photos keeps only
 * a small copy on the device ("Optimize Storage"), PhotoKit downloads the
 * original from the person's own iCloud when asked for the file (getLocalUri,
 * and expo-image for a `ph://` photo), the same way the Photos app does.
 *
 * Granular permissions (Android only): photos and videos, never audio. The feature
 * is iOS only (Android declares no media permission, app.config.ts), so on Android
 * the settings never offer it and nothing here is called.
 *
 * The module is loaded lazily, on the first call: nothing of it runs at launch,
 * and only when the person has chosen library albums (or opens the picker).
 */
import type * as MediaLibraryModule from 'expo-media-library'
import type { NativeAlbumLike } from './albums'

type MediaLibrary = typeof MediaLibraryModule
let loaded: MediaLibrary | null = null
const ml = (): MediaLibrary => (loaded ??= require('expo-media-library') as MediaLibrary)

export interface PermissionLike {
  status?: string
  granted?: boolean
  canAskAgain?: boolean
  accessPrivileges?: string
}

/** The asset fields the playlist reads (expo-media-library's Asset). */
export interface NativeAssetLike {
  id: string
  uri: string
  mediaType: string
  mediaSubtypes?: readonly string[]
  /** Seconds (videos). */
  duration?: number
}

export interface AssetPage {
  assets: NativeAssetLike[]
  endCursor: string
  hasNextPage: boolean
}

export interface AssetQuery {
  /** The album's id, or null for every item the app may see (Selected Photos access only). */
  albumId: string | null
  first: number
  after?: string
}

export interface LibraryPort {
  getPermissions(): Promise<PermissionLike>
  requestPermissions(): Promise<PermissionLike>
  /** iOS "Manage selection": the system sheet to change which photos the app may see (Selected Photos access). */
  presentPermissionsPicker(): Promise<void>
  getAlbums(): Promise<NativeAlbumLike[]>
  /** One page of an album's photos and videos, newest first. */
  getAssets(query: AssetQuery): Promise<AssetPage>
  /** A file uri the video player can open (iOS downloads the video from iCloud first when it has to), or null. */
  getLocalUri(assetId: string): Promise<string | null>
  /**
   * An album's cover (its newest photo or video, as a uri expo-image shows at thumbnail size, or null
   * when it is empty) and how many photos and videos it holds. A null id is every item the app may see
   * (Selected Photos access). One small read: the first item and the count.
   */
  peek(albumId: string | null): Promise<AlbumPeek>
  /**
   * Called when the library, or which photos the app may see, changes (Manage selection). The picker
   * listens only while it shows Selected Photos access; the screensaver never listens (it reads again
   * on a timer instead, which costs less on a large library).
   */
  watch(listener: () => void): { remove: () => void }
  /**
   * Delete a copy that expo-media-library exported into the app's cache (getLocalUri of a video PhotoKit
   * returns as a composition). The screensaver plays only the library's own files and keeps no copies.
   */
  discardCopy(uri: string): void
}

export interface AlbumPeek {
  coverUri: string | null
  count: number
}

const GRANULAR: MediaLibraryModule.GranularPermission[] = ['photo', 'video']
const MEDIA: MediaLibraryModule.MediaTypeValue[] = ['photo', 'video']
const FILTER: MediaLibraryModule.MediaTypeFilter[] = ['photo', 'video']
/** Newest first ('creationTime' descending). */
const NEWEST_FIRST: MediaLibraryModule.SortByValue[] = [['creationTime', false]]

export const libraryPort: LibraryPort = {
  getPermissions: () => ml().getPermissionsAsync(false, GRANULAR),
  requestPermissions: () => ml().requestPermissionsAsync(false, GRANULAR),
  presentPermissionsPicker: () => ml().presentPermissionsPickerAsync(FILTER),
  getAlbums: async () => (await ml().getAlbumsAsync({ includeSmartAlbums: true })) as NativeAlbumLike[],
  async getAssets({ albumId, first, after }) {
    const page = await ml().getAssetsAsync({
      ...(albumId !== null ? { album: albumId } : {}),
      ...(after !== undefined ? { after } : {}),
      first,
      mediaType: MEDIA,
      sortBy: NEWEST_FIRST,
    })
    return { assets: page.assets, endCursor: page.endCursor, hasNextPage: page.hasNextPage }
  },
  async getLocalUri(assetId) {
    const info = await ml().getAssetInfoAsync(assetId, { shouldDownloadFromNetwork: true })
    return typeof info.localUri === 'string' && info.localUri !== '' ? info.localUri : null
  },
  async peek(albumId) {
    const page = await ml().getAssetsAsync({ ...(albumId !== null ? { album: albumId } : {}), first: 1, mediaType: MEDIA, sortBy: NEWEST_FIRST })
    const count = typeof page.totalCount === 'number' && Number.isFinite(page.totalCount) ? page.totalCount : page.assets.length
    return { coverUri: page.assets[0]?.uri ?? null, count }
  },
  watch(listener) {
    const sub = ml().addListener(() => listener())
    return { remove: () => sub.remove() }
  },
  discardCopy(uri) {
    try {
      const { File } = require('expo-file-system') as typeof import('expo-file-system')
      const file = new File(uri.startsWith('file:') ? uri : `file://${uri}`)
      if (file.exists) file.delete()
    } catch {
      // Best effort: the system clears the caches folder when it needs the space.
    }
  },
}
