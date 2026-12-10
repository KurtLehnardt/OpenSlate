/**
 * The slideshow scheduler (#178). A small store: it holds the playlist and
 * the photo on screen, and one timer that advances to the next photo. No
 * React, no clock of its own: the timer functions and the file resolver are
 * injected, so tests run it for simulated hours with fake timers.
 *
 * Built for a wall iPad that shows it all night (2 GB of RAM):
 *  - at most ONE timer is pending, and none while stopped, paused, or with
 *    fewer than two playable photos;
 *  - it holds ids, file names and two resolved uris (current and next), never
 *    a decoded image and never a growing list. The failed-id set is pruned to
 *    the ids still in the playlist;
 *  - the snapshot object only changes when the photo on screen or the next
 *    one changes.
 *
 * Only the NEXT photo is ever prepared (the view decodes it hidden, at screen
 * size) so the crossfade has nothing to wait for.
 */
import { firstPlayable, reconcileStart, type PlaylistEntry } from './playlist'

export interface Slide {
  id: string
  uri: string
  caption: string | null
}

export interface SlideshowSnapshot {
  /** The photo to show, or null: nothing can play (empty list, every file missing), so the clock shows alone. */
  current: Slide | null
  /** The one photo to prepare behind it, or null when there is no other photo. */
  next: Slide | null
}

export interface SlideshowTimers {
  setTimeout: (fn: () => void, ms: number) => unknown
  clearTimeout: (handle: unknown) => void
}

export interface SlideshowDeps {
  /** The local uri of an entry's file, or null when the file is missing. */
  resolveUri: (entry: PlaylistEntry) => string | null
  timers?: SlideshowTimers
}

export interface Slideshow {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => SlideshowSnapshot
  /** Replace the playlist. The photo on screen stays when it is still in it. */
  setEntries: (entries: readonly PlaylistEntry[]) => void
  setIntervalMs: (ms: number) => void
  /** Begin (or continue) advancing. Idempotent. */
  start: () => void
  /** Stop advancing and release the timer. Idempotent. */
  stop: () => void
  /** Hidden: no timer runs. */
  pause: () => void
  /** Visible again: the photo on screen gets a full interval from now. */
  resume: () => void
  /** The photo with this id could not be shown (decode error): never pick it again, move on. */
  reportFailed: (id: string) => void
}

/** Floor for the interval, so a bad value can never spin. */
export const MIN_INTERVAL_MS = 1000

const EMPTY: SlideshowSnapshot = { current: null, next: null }

const defaultTimers: SlideshowTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
}

export function createSlideshow(deps: SlideshowDeps, initialIntervalMs: number): Slideshow {
  const timers = deps.timers ?? defaultTimers
  const listeners = new Set<() => void>()

  let entries: readonly PlaylistEntry[] = []
  let intervalMs = Math.max(MIN_INTERVAL_MS, initialIntervalMs)
  let cursor = 0
  let failed = new Set<string>()
  let started = false
  let paused = false
  let handle: unknown = null
  let snapshot: SlideshowSnapshot = EMPTY

  const emit = () => {
    for (const l of [...listeners]) l()
  }

  const toSlide = (index: number, uri: string): Slide => {
    const e = entries[index]
    return { id: e.id, uri, caption: e.caption }
  }

  /** Recompute current and next from the cursor; notify only when either changed. */
  function refresh(): void {
    const cur = firstPlayable(entries, cursor, deps.resolveUri, failed)
    let next: SlideshowSnapshot = EMPTY
    if (cur) {
      cursor = cur.index
      const nxt = firstPlayable(entries, cur.index + 1, deps.resolveUri, new Set([...failed, entries[cur.index].id]))
      next = { current: toSlide(cur.index, cur.uri), next: nxt ? toSlide(nxt.index, nxt.uri) : null }
    }
    const a = snapshot
    const same =
      a.current?.id === next.current?.id &&
      a.current?.uri === next.current?.uri &&
      a.next?.id === next.next?.id &&
      a.next?.uri === next.next?.uri &&
      a.current?.caption === next.current?.caption
    if (same) return
    snapshot = next
    emit()
  }

  function clearTimer(): void {
    if (handle !== null) {
      timers.clearTimeout(handle)
      handle = null
    }
  }

  /** (Re)arm the single timer: only while running, visible, and there is a next photo to go to. */
  function arm(): void {
    clearTimer()
    if (!started || paused || !snapshot.next) return
    handle = timers.setTimeout(onTimer, intervalMs)
  }

  function onTimer(): void {
    handle = null
    advance()
  }

  function advance(): void {
    if (snapshot.next) {
      const nextId = snapshot.next.id
      const i = entries.findIndex((e) => e.id === nextId)
      cursor = i >= 0 ? i : cursor + 1
    }
    refresh()
    arm()
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: () => snapshot,
    setEntries(next) {
      const prevId = snapshot.current?.id ?? null
      cursor = reconcileStart(entries, prevId, next)
      const ids = new Set(next.map((e) => e.id))
      failed = new Set([...failed].filter((id) => ids.has(id)))
      entries = next
      const before = snapshot
      refresh()
      // The photo on screen changed (removed, or the list was empty): it gets a fresh interval.
      if (snapshot.current?.id !== before.current?.id || handle === null) arm()
    },
    setIntervalMs(ms) {
      const clamped = Math.max(MIN_INTERVAL_MS, ms)
      if (clamped === intervalMs) return
      intervalMs = clamped
      if (handle !== null) arm()
    },
    start() {
      if (started) return
      started = true
      refresh()
      arm()
    },
    stop() {
      started = false
      clearTimer()
    },
    pause() {
      paused = true
      clearTimer()
    },
    resume() {
      if (!paused) return
      paused = false
      // Files may have changed while hidden.
      refresh()
      arm()
    },
    reportFailed(id) {
      if (!entries.some((e) => e.id === id)) return
      failed.add(id)
      const wasCurrent = snapshot.current?.id === id
      refresh()
      if (wasCurrent) arm()
      else if (handle === null) arm()
    },
  }
}
