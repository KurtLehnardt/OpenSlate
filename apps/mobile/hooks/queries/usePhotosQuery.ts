import { useQuery } from '@tanstack/react-query'
import { getRepos } from '../../lib/db/client'
import { useHousehold } from '../../contexts/HouseholdContext'
import type { MediaRecord } from '../../lib/db/rows'
import type { AlbumSummary } from '../../lib/db/repos/types'

const NO_ALBUMS: AlbumSummary[] = []
const NO_MEDIA: MediaRecord[] = []

/** Route id and selection key for "All photos" (every photo, in no album or any). */
export const ALL_PHOTOS = 'all'

/**
 * Albums with their item counts and covers (repos.albums.list: a fixed number
 * of queries). Refreshes when the albums or media tables change
 * (useLocalInvalidation: ['albums', 'media']).
 */
export function useAlbumsQuery(): { albums: AlbumSummary[]; loading: boolean } {
  const { household } = useHousehold()
  const householdId = household?.id
  const q = useQuery({
    queryKey: ['albums', householdId],
    queryFn: async () => (await getRepos()).albums.list(householdId as string),
    enabled: !!householdId,
  })
  return { albums: q.data ?? NO_ALBUMS, loading: !!householdId && q.isPending }
}

/**
 * The photos of one album in album order, or all of the household's photos
 * (albumId ALL_PHOTOS), newest first. Rows only: files are read by the grid
 * cells that are on screen.
 */
export function useMediaQuery(albumId: string): { media: MediaRecord[]; loading: boolean } {
  const { household } = useHousehold()
  const householdId = household?.id
  const q = useQuery({
    queryKey: ['media', householdId, albumId],
    queryFn: async () => {
      const repos = await getRepos()
      return albumId === ALL_PHOTOS
        ? repos.media.list(householdId as string)
        : repos.media.list(householdId as string, { albumId })
    },
    enabled: !!householdId,
  })
  return { media: q.data ?? NO_MEDIA, loading: !!householdId && q.isPending }
}
