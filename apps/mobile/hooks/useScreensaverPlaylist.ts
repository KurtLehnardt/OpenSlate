import { useMemo, useState } from 'react'
import { useAlbumsQuery, useMediaQuery, ALL_PHOTOS } from './queries/usePhotosQuery'
import { buildPlaylist, passSeed, selectPhotos, type PlaylistEntry } from '../lib/screensaver/playlist'
import type { Arrange } from '../lib/screensaver/slideshow'
import type { ScreensaverSettings } from '../lib/screensaver/settings'

const NONE: PlaylistEntry[] = []

/**
 * The photos the slideshow plays (all photos newest first, then only those of
 * the chosen albums), and how a pass over them is ordered. The queries refresh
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
  const entries = useMemo(() => {
    const picked = selectPhotos(media, albums, { mode: albumMode, albumIds })
    return picked.length === 0 ? NONE : picked
  }, [media, albums, albumMode, albumIds])
  const arrange = useMemo<Arrange>(
    () => (list, pass) => buildPlaylist(list, { shuffle, seed: passSeed(seed, pass) }),
    [shuffle, seed]
  )
  return { entries, arrange, loading: albumsLoading || mediaLoading }
}
