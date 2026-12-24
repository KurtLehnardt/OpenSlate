import { useEffect, useMemo, useState } from 'react'
import { AppState, Platform } from 'react-native'
import type { LibraryAlbumRef } from '../lib/photos-library/albums'
import { libraryPort, type LibraryPort } from '../lib/photos-library/native'
import { createLibraryFeed, libraryPlaylist } from '../lib/photos-library/playlist'
import { isForegroundTransition } from '../lib/external-calendar/refresh'
import type { PlaylistEntry } from '../lib/screensaver/playlist'

const NONE: PlaylistEntry[] = []

/**
 * The screensaver entries of the chosen Photos library albums
 * (docs/specs/photos-library-albums.md): read when the screensaver starts, every
 * LIBRARY_REFRESH_MS while it shows, and when the app comes back to the
 * foreground (iCloud Photos may have added or removed items). Mount it only
 * while the overlay is up. With no library albums chosen (and on Android, where
 * the feature is not offered) it reads nothing, loads no native module, arms no
 * timer and listens to nothing: the slideshow is exactly what it was before.
 */
export function useLibraryPlaylist(refs: readonly LibraryAlbumRef[], port: LibraryPort = libraryPort): PlaylistEntry[] {
  const [entries, setEntries] = useState<PlaylistEntry[]>(NONE)
  const active = refs.length > 0 && Platform.OS === 'ios'
  // The choice as a value, so a new array with the same albums does not read again.
  const key = useMemo(() => refs.map((r) => `${r.id}\u0000${r.title}\u0000${r.type}`).join('\u0001'), [refs])
  useEffect(() => {
    if (!active) {
      setEntries(NONE)
      return
    }
    const feed = createLibraryFeed({
      refs,
      load: (list) => libraryPlaylist(list, port),
      onEntries: (next) => setEntries(next.length === 0 ? NONE : next),
    })
    feed.start()
    let previous = AppState.currentState
    const sub = AppState.addEventListener('change', (next) => {
      if (isForegroundTransition(previous, next)) feed.foreground()
      previous = next
    })
    return () => {
      sub.remove()
      feed.stop()
    }
    // `key` stands for `refs`.
  }, [key, active, port])
  return active ? entries : NONE
}
