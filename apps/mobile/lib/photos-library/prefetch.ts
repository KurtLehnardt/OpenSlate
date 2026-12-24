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
 *    has no uri yet; at most ONE native request runs at a time, and nothing else is fetched;
 *  - until the file is there the video has no uri, so the slideshow plays past it
 *    and never waits (it plays on the next pass, once fetched);
 *  - a fetch that fails, finds nothing, finds an exported copy in the app's cache,
 *    or takes longer than the timeout marks the video failed: the slideshow skips it
 *    for the rest of this showing.
 *
 * A timed-out request cannot be cancelled through expo-media-library and may still
 * be downloading, so no other request starts until it has answered (downloads never
 * pile up). Meanwhile another video is answered "cannot fetch now" (false), so the
 * slideshow plays past it instead of waiting; when the old request answers, onIdle
 * lets the slideshow ask again. Only uris are kept (a bounded map), never file contents.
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
   * Fetch this entry ahead. True when it is a library video that is ready or being
   * fetched now, so the caller asks for nothing further ahead; false for anything this
   * cannot help with now (an imported file that is missing, a failed video, or another
   * video while a request is still running).
   */
  prefetch: (entry: PlaylistEntry) => boolean
  /** Stop: the running fetch's answer is ignored and its timer released. */
  stop: () => void
}

/** True for a library item whose uri the video player can open as it is (Android reports a file uri). */
const isFileUri = (uri: string | undefined): boolean => typeof uri === 'string' && uri.startsWith('file:')

/**
 * A file expo-media-library exported into the app's own cache (it does so for a video that PhotoKit
 * returns as a composition, such as slow motion): a copy, which the screensaver never plays or keeps.
 * The library's own files are outside the app's container.
 */
export function isAppCacheCopy(uri: string): boolean {
  let path = uri
  try {
    path = decodeURI(uri)
  } catch {
    path = uri
  }
  return path.includes('/Caches/MediaLibrary/') || (path.includes('/Data/Application/') && path.includes('/Library/Caches/'))
}

export function createLibraryPrefetcher(deps: {
  getLocalUri: (assetId: string) => Promise<string | null>
  /** A video became playable: the slideshow recomputes its next slide. */
  onReady: (entryId: string) => void
  /** A video cannot be played: the slideshow skips it. */
  onFailed: (entryId: string) => void
  /** A request that held up others has answered (after its timeout): the slideshow may ask again. */
  onIdle?: () => void
  /** An exported copy was found in the app's cache: delete it. */
  discard?: (uri: string) => void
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
  // The video the slideshow is waiting for (until its answer or its timeout).
  let waiting: { id: string; handle: unknown; token: number } | null = null
  // The native request still running, timed out or not: nothing else starts until it answers.
  let native: { id: string; token: number } | null = null
  // Another video was turned away while a request ran: tell the slideshow when it is free.
  let turnedAway = false
  let token = 0
  let stopped = false

  const remember = (id: string, uri: string) => {
    ready.delete(id)
    ready.set(id, uri)
    while (ready.size > MAX_PREFETCHED_URIS) {
      const oldest = ready.keys().next().value
      if (oldest === undefined) break
      ready.delete(oldest)
    }
  }

  const fail = (id: string) => {
    failed.add(id)
    deps.onFailed(id)
  }

  /** The JS timeout: give up waiting (the native request may still run). */
  const timedOut = (mine: number, id: string) => {
    if (!waiting || waiting.token !== mine) return
    waiting = null
    fail(id)
  }

  /** The native request answered. */
  const answered = (mine: number, id: string, raw: string | null) => {
    if (!native || native.token !== mine) return
    native = null
    const uri = typeof raw === 'string' && raw !== '' ? raw : null
    const copy = uri !== null && isAppCacheCopy(uri)
    if (copy) deps.discard?.(uri as string)
    const stillWaiting = waiting !== null && waiting.token === mine
    if (stillWaiting && waiting) {
      timers.clearTimeout(waiting.handle)
      waiting = null
      if (uri !== null && !copy) {
        remember(id, uri)
        deps.onReady(id)
      } else {
        fail(id)
      }
    }
    if (stopped) return
    // Others were turned away (or this answer came after its timeout): ask again now that nothing runs.
    if (turnedAway || !stillWaiting) {
      turnedAway = false
      deps.onIdle?.()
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
      if (stopped || !needsFetch(entry) || failed.has(entry.id)) return false
      if (ready.has(entry.id)) return true
      if (native) {
        // This one is being fetched; another one cannot start until the running request answers.
        if (waiting && waiting.id === entry.id) return true
        turnedAway = true
        return false
      }
      const mine = ++token
      const id = entry.id
      const assetId = entry.assetId as string
      native = { id, token: mine }
      waiting = { id, token: mine, handle: timers.setTimeout(() => timedOut(mine, id), timeoutMs) }
      let request: Promise<string | null>
      try {
        request = deps.getLocalUri(assetId)
      } catch {
        request = Promise.resolve(null)
      }
      request.then(
        (uri) => answered(mine, id, uri),
        () => answered(mine, id, null)
      )
      return true
    },
    stop() {
      stopped = true
      if (waiting) timers.clearTimeout(waiting.handle)
      waiting = null
      turnedAway = false
    },
  }
}
