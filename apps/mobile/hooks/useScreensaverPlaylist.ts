import { useMemo, useState } from 'react'
import { useAlbumsQuery, useMediaQuery, ALL_PHOTOS } from './queries/usePhotosQuery'
import { buildPlaylist, selectPhotos, type PlaylistEntry } from '../lib/screensaver/playlist'
import type { ScreensaverSettings } from '../lib/screensaver/settings'

const NONE: PlaylistEntry[] = []

/**
 * The photos the slideshow plays, from the albums and media queries (both
 * refresh when photos or albums change, so a deleted photo or a changed album
 * reaches the overlay while it shows). The shuffle seed is fixed for as long as
 * the overlay is mounted: a new order each time it appears, no reshuffle on an edit.
 * Mount this only while the overlay is up.
 */
export function useScreensaverPlaylist(settings: ScreensaverSettings): { entries: PlaylistEntry[]; loading: boolean } {
  const { albums, loading: albumsLoading } = useAlbumsQuery()
  const { media, loading: mediaLoading } = useMediaQuery(ALL_PHOTOS)
  const [seed] = useState(() => Math.floor(Math.random() * 2 ** 31))
  const { albumMode, albumIds, shuffle } = settings
  const entries = useMemo(() => {
    const picked = selectPhotos(media, albums, { mode: albumMode, albumIds })
    return picked.length === 0 ? NONE : buildPlaylist(picked, { shuffle, seed })
  }, [media, albums, albumMode, albumIds, shuffle, seed])
  return { entries, loading: albumsLoading || mediaLoading }
}
