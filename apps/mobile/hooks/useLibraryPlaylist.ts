import { useEffect, useMemo, useRef, useState } from 'react'
import { AppState, Platform } from 'react-native'
import type { LibraryAlbumRef } from '../lib/photos-library/albums'
import { libraryPort, type LibraryPort } from '../lib/photos-library/native'
import { createLibraryFeed, libraryPlaylist } from '../lib/photos-library/playlist'
import { isForegroundTransition } from '../lib/external-calendar/refresh'
import type { PlaylistEntry } from '../lib/screensaver/playlist'

const NONE: PlaylistEntry[] = []

/**
 * How long the screensaver waits for the first read of the library albums before it starts
 * without them. Waiting lets the first playlist hold both parts, so the slideshow resumes on a
 * library slide (shuffle off) instead of starting over on an imported one.
 */
export const LIBRARY_FIRST_READ_WAIT_MS = 3000

export interface LibraryPlaylist {
  entries: PlaylistEntry[]
  /** The first read finished (or took longer than LIBRARY_FIRST_READ_WAIT_MS). Always true with no library albums. */
  ready: boolean
}

export interface LibraryPlaylistHookOptions {
  /** The Photos library (a fake in tests). */
  port?: LibraryPort
  /** Chosen albums were renamed in Photos: id -> current title, to refresh the stored titles. */
  onRenamed?: (titles: Record<string, string>) => void
}

/**
 * The screensaver entries of the chosen Photos library albums
 * (docs/specs/photos-library-albums.md): read when the screensaver starts, every
 * LIBRARY_REFRESH_MS while it shows, and when the app comes back to the
 * foreground (iCloud Photos may have added or removed items). Mount it only
 * while the overlay is up. With no library albums chosen (and on Android, where
 * the feature is not offered) it reads nothing, loads no native module, arms no
 * timer and listens to nothing, and is ready at once: the slideshow is exactly
 * what it was before.
 */
export function useLibraryPlaylist(refs: readonly LibraryAlbumRef[], options: LibraryPlaylistHookOptions = {}): LibraryPlaylist {
  const port = options.port ?? libraryPort
  const active = refs.length > 0 && Platform.OS === 'ios'
  const [entries, setEntries] = useState<PlaylistEntry[]>(NONE)
  const [firstDone, setFirstDone] = useState(false)
  // The latest list and callback, read at each read: a refreshed title (same albums) does not start the feed over.
  const latest = useRef({ refs, onRenamed: options.onRenamed })
  latest.current = { refs, onRenamed: options.onRenamed }
  const key = useMemo(() => refs.map((r) => `${r.id}\u0000${r.type}`).join('\u0001'), [refs])
  useEffect(() => {
    setFirstDone(false)
    if (!active) {
      setEntries(NONE)
      return
    }
    const done = () => setFirstDone(true)
    const wait = setTimeout(done, LIBRARY_FIRST_READ_WAIT_MS)
    const feed = createLibraryFeed({
      refs: latest.current.refs,
      load: () => libraryPlaylist(latest.current.refs, port, { onRenamed: (titles) => latest.current.onRenamed?.(titles) }),
      onEntries: (next) => setEntries(next.length === 0 ? NONE : next),
      onSettled: done,
    })
    feed.start()
    let previous = AppState.currentState
    const sub = AppState.addEventListener('change', (next) => {
      if (isForegroundTransition(previous, next)) feed.foreground()
      previous = next
    })
    return () => {
      clearTimeout(wait)
      sub.remove()
      feed.stop()
    }
    // `key` stands for `refs` (ids and types; titles are read through `latest`).
  }, [key, active, port])
  return active ? { entries, ready: firstDone } : { entries: NONE, ready: true }
}
