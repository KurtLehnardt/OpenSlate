/**
 * Prefetch one ahead for Photos library videos (docs/specs/photos-library-albums.md).
 *
 * A library photo needs nothing: its `ph://` uri goes straight to expo-image,
 * which asks PhotoKit for it at screen size (downloading it from iCloud when the
 * device keeps only a small copy) while it is the hidden NEXT photo, so that is
 * already one ahead. A library video needs a file the player can open, and with
 * iCloud "Optimize Storage" that may mean a download. So:
 *
 *  - the slideshow asks for the slide after the one on screen (prefetch) when it
 *    has no uri yet; at most ONE fetch runs at a time, and nothing else is fetched;
 *  - until the file is there the video has no uri, so the slideshow plays past it
 *    and never waits (it plays on the next pass, once fetched);
 *  - a fetch that fails, finds nothing, or takes longer than the timeout marks the
 *    video failed: the slideshow skips it for the rest of this showing.
 *
 * Only uris are kept (a bounded map), never file contents. A timed-out request
 * cannot be cancelled through expo-media-library; its late answer is ignored.
 */
import type { PlaylistEntry } from '../screensaver/playlist'

/** The longest a library video may take to become playable. */
export const VIDEO_PREFETCH_TIMEOUT_MS = 60_000

/** Most video uris remembered while the screensaver shows. */
export const MAX_PREFETCHED_URIS = 200

export interface PrefetchTimers {
  setTimeout: (fn: () => void, ms: number) => unknown
  clearTimeout: (handle: unknown) => void
}

export interface LibraryPrefetcher {
  /** The uri to show for a library entry now, or null while a video has no file yet (or failed). */
  uriOf: (entry: PlaylistEntry) => string | null
  /**
   * Fetch this entry ahead. True when it is a library video that is (or will be)
   * fetched, so the caller asks for nothing further ahead; false for anything this
   * cannot help with (an imported file that is missing, a failed video).
   */
  prefetch: (entry: PlaylistEntry) => boolean
  /** Stop: the running fetch's answer is ignored and its timer released. prefetch may be called again later. */
  stop: () => void
}

/** True for a library item whose uri the video player can open as it is (Android reports a file uri). */
const isFileUri = (uri: string | undefined): boolean => typeof uri === 'string' && uri.startsWith('file:')

export function createLibraryPrefetcher(deps: {
  getLocalUri: (assetId: string) => Promise<string | null>
  /** A video became playable: the slideshow recomputes its next slide. */
  onReady: (entryId: string) => void
  /** A video cannot be played: the slideshow skips it. */
  onFailed: (entryId: string) => void
  timeoutMs?: number
  timers?: PrefetchTimers
}): LibraryPrefetcher {
  const timers: PrefetchTimers = deps.timers ?? {
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  }
  const timeoutMs = Math.max(1000, deps.timeoutMs ?? VIDEO_PREFETCH_TIMEOUT_MS)
  const ready = new Map<string, string>()
  const failed = new Set<string>()
  let inFlight: { id: string; handle: unknown; token: number } | null = null
  let token = 0

  const remember = (id: string, uri: string) => {
    ready.delete(id)
    ready.set(id, uri)
    while (ready.size > MAX_PREFETCHED_URIS) {
      const oldest = ready.keys().next().value
      if (oldest === undefined) break
      ready.delete(oldest)
    }
  }

  const settle = (mine: number, id: string, uri: string | null) => {
    if (!inFlight || inFlight.token !== mine) return
    timers.clearTimeout(inFlight.handle)
    inFlight = null
    if (uri) {
      remember(id, uri)
      deps.onReady(id)
    } else {
      failed.add(id)
      deps.onFailed(id)
    }
  }

  const needsFetch = (e: PlaylistEntry) => e.assetId !== undefined && e.kind === 'video' && !isFileUri(e.assetUri)

  return {
    uriOf(entry) {
      if (entry.assetId === undefined) return null
      if (!needsFetch(entry)) return entry.assetUri ?? null
      if (failed.has(entry.id)) return null
      return ready.get(entry.id) ?? null
    },
    prefetch(entry) {
      if (!needsFetch(entry) || failed.has(entry.id)) return false
      if (ready.has(entry.id)) return true
      // One at a time: the one running finishes (or times out) first.
      if (inFlight) return true
      const mine = ++token
      const id = entry.id
      const assetId = entry.assetId as string
      inFlight = { id, token: mine, handle: timers.setTimeout(() => settle(mine, id, null), timeoutMs) }
      let request: Promise<string | null>
      try {
        request = deps.getLocalUri(assetId)
      } catch {
        request = Promise.resolve(null)
      }
      request.then(
        (uri) => settle(mine, id, typeof uri === 'string' && uri !== '' ? uri : null),
        () => settle(mine, id, null)
      )
      return true
    },
    stop() {
      if (inFlight) timers.clearTimeout(inFlight.handle)
      inFlight = null
      token += 1
    },
  }
}
