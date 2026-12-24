import { useMemo, useState } from 'react'
import { useAlbumsQuery, useMediaQuery, ALL_PHOTOS } from './queries/usePhotosQuery'
import { useLibraryPlaylist } from './useLibraryPlaylist'
import { getDb } from '../lib/db/client'
import { refreshLibraryAlbumTitles } from '../lib/screensaver/persist'
import { buildPlaylist, passSeed, selectPhotos, type PlaylistEntry } from '../lib/screensaver/playlist'
import type { Arrange } from '../lib/screensaver/slideshow'
import type { ScreensaverSettings } from '../lib/screensaver/settings'

const NONE: PlaylistEntry[] = []

/** Albums renamed in Photos: refresh their stored titles (a device setting; the kv change reaches the settings query by itself). */
function saveRenamed(titles: Record<string, string>): void {
  void getDb()
    .then((d) => refreshLibraryAlbumTitles(d, titles))
    .catch(() => {})
}

/** The imported photos, then the Photos library ones. Either list alone is returned as it is (so an unchanged list keeps its identity). */
export function mergeEntries(imported: readonly PlaylistEntry[], library: readonly PlaylistEntry[]): PlaylistEntry[] {
  if (library.length === 0) return imported.length === 0 ? NONE : (imported as PlaylistEntry[])
  if (imported.length === 0) return library as PlaylistEntry[]
  return [...imported, ...library]
}

/**
 * The photos the slideshow plays (all photos newest first, then only those of
 * the chosen albums, followed by the chosen Photos library albums, each newest
 * first: hooks/useLibraryPlaylist, waited for at the start so a resume can land
 * on a library slide), and how a pass over them is ordered. The queries refresh
 * when photos or albums change, so a deleted photo or a changed album reaches
 * the overlay while it shows. With shuffle on, the order of each pass comes from a
 * new seed (passSeed), and the base seed is fixed while the overlay is mounted: a
 * new order each time it appears and each time the playlist has been played through,
 * with no reshuffle on an edit. Mount this only while the overlay is up.
 */
export function useScreensaverPlaylist(settings: ScreensaverSettings): { entries: PlaylistEntry[]; arrange: Arrange; loading: boolean } {
  const { albums, loading: albumsLoading } = useAlbumsQuery()
  const { media, loading: mediaLoading } = useMediaQuery(ALL_PHOTOS)
  const [seed] = useState(() => Math.floor(Math.random() * 2 ** 31))
  const { albumMode, albumIds, shuffle } = settings
  const library = useLibraryPlaylist(settings.libraryAlbums, { onRenamed: saveRenamed })
  const imported = useMemo(() => {
    const picked = selectPhotos(media, albums, { mode: albumMode, albumIds })
    return picked.length === 0 ? NONE : picked
  }, [media, albums, albumMode, albumIds])
  // Until the first read of the library albums (at most LIBRARY_FIRST_READ_WAIT_MS), nothing: the first playlist holds both parts.
  const entries = useMemo(() => (library.ready ? mergeEntries(imported, library.entries) : NONE), [imported, library.ready, library.entries])
  const arrange = useMemo<Arrange>(
    () => (list, pass) => buildPlaylist(list, { shuffle, seed: passSeed(seed, pass) }),
    [shuffle, seed]
  )
  return { entries, arrange, loading: albumsLoading || mediaLoading }
}
