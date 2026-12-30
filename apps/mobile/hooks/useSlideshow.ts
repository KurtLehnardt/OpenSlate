import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { mediaFileUri } from '../lib/media-files'
import { libraryPort } from '../lib/photos-library/native'
import { createLibraryPrefetcher, type LibraryPrefetcher } from '../lib/photos-library/prefetch'
import type { PlaylistEntry } from '../lib/screensaver/playlist'
import { createSlideshow, type Arrange, type Slideshow, type SlideshowSnapshot } from '../lib/screensaver/slideshow'

/**
 * React binding for the slideshow store (lib/screensaver/slideshow.ts). The
 * store lives as long as the overlay content does: it starts on mount and
 * stops (timer released, listeners gone) on unmount. It pauses while the app
 * is not active (the video layer pauses its player at the same moment), and applies a new playlist or interval without restarting.
 *
 * Photos library entries (docs/specs/photos-library-albums.md) resolve through the
 * prefetcher: a photo to its `ph://` uri, a video to its file once fetched (one
 * ahead, lib/photos-library/prefetch). With no library entries it is never used.
 */
export function useSlideshow(
  entries: readonly PlaylistEntry[],
  arrange: Arrange,
  intervalMs: number,
  /** The photo to start at (resume), read once when the overlay appears. */
  startId: string | null,
  /** Videos play (false with Reduce Motion: a video is held like a photo). */
  videosPlay = true
): SlideshowSnapshot & {
  reportFailed: (id: string) => void
  reportVideoEnded: (id: string) => void
  /** A swipe: the next slide now, with a full interval. */
  showNext: () => void
  /** A swipe the other way: the previous slide (wrapping), with a full interval. */
  showPrevious: () => void
  /** A finger went down: the slide does not change by itself under it. */
  touchStart: () => void
  /** The finger is up, or the touch was cancelled. */
  touchEnd: () => void
} {
  const [{ store, prefetcher }] = useState<{ store: Slideshow; prefetcher: LibraryPrefetcher }>(() => {
    // The prefetcher's callbacks run after a fetch settles, when the store exists.
    const ref: { store: Slideshow | null } = { store: null }
    const p = createLibraryPrefetcher({
      getLocalUri: (assetId) => libraryPort.getLocalUri(assetId),
      onReady: () => ref.store?.refreshFiles(),
      onFailed: (id) => ref.store?.reportFailed(id),
      onIdle: () => ref.store?.refreshFiles(),
      discard: (uri) => libraryPort.discardCopy(uri),
    })
    ref.store = createSlideshow(
      { resolveUri: (e) => (e.assetId !== undefined ? p.uriOf(e) : mediaFileUri(e.fileName)), arrange, prefetch: p.prefetch },
      intervalMs,
      { startId }
    )
    return { store: ref.store, prefetcher: p }
  })
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)

  useEffect(() => {
    store.setIntervalMs(intervalMs)
  }, [store, intervalMs])

  useEffect(() => {
    store.setVideosPlay(videosPlay)
  }, [store, videosPlay])

  useEffect(() => {
    store.setArrange(arrange)
  }, [store, arrange])

  useEffect(() => {
    store.setEntries(entries)
  }, [store, entries])

  useEffect(() => {
    store.start()
    if (AppState.currentState !== 'active') store.pause()
    const sub = AppState.addEventListener('change', (s) => (s === 'active' ? store.resume() : store.pause()))
    return () => {
      sub.remove()
      store.stop()
      prefetcher.stop()
    }
  }, [store, prefetcher])

  const reportFailed = useCallback((id: string) => store.reportFailed(id), [store])
  const reportVideoEnded = useCallback((id: string) => store.reportVideoEnded(id), [store])
  const showNext = useCallback(() => store.showNext(), [store])
  const showPrevious = useCallback(() => store.showPrevious(), [store])
  return {
    current: snapshot.current,
    next: snapshot.next,
    reportFailed,
    reportVideoEnded,
    showNext,
    showPrevious,
    touchStart: store.touchStart,
    touchEnd: store.touchEnd,
  }
}
