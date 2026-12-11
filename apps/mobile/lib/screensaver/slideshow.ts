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
 * Order: `entries` come in unarranged and `arrange(entries, pass)` puts them
 * in the order of one pass (identity for album order; a seeded shuffle with a
 * new seed per pass for shuffle). When a pass ends, the next photo is the first
 * of the NEXT pass's order, so the same sequence never repeats all night.
 *
 * Only the NEXT photo is ever prepared (the view decodes it hidden, at screen
 * size) so the crossfade has nothing to wait for.
 */
import { firstPlayable, firstPlayableAfter, reconcileStart, type PlaylistEntry } from './playlist'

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

/** The order of one pass over the photos. */
export type Arrange = (entries: readonly PlaylistEntry[], pass: number) => readonly PlaylistEntry[]

export interface SlideshowDeps {
  /** The local uri of an entry's file, or null when the file is missing. */
  resolveUri: (entry: PlaylistEntry) => string | null
  /** The order of pass `pass` (0, 1, 2, ...). Defaults to the order given, every pass. */
  arrange?: Arrange
  timers?: SlideshowTimers
}

export interface SlideshowOptions {
  /** Start at this photo when the first (non-empty) playlist arrives and it is in it: resume where it stopped. */
  startId?: string | null
}

export interface Slideshow {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => SlideshowSnapshot
  /** Replace the playlist. The photo on screen stays when it is still in it. */
  setEntries: (entries: readonly PlaylistEntry[]) => void
  /** Change how a pass is ordered (shuffle on or off). The photo on screen stays when it is still in the list. */
  setArrange: (arrange: Arrange) => void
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

const identity: Arrange = (entries) => entries

const defaultTimers: SlideshowTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
}

/** Where the next photo is: in this pass at `index`, or at the start of the next pass (`order`). */
interface NextRef {
  index: number
  order: readonly PlaylistEntry[] | null
}

export function createSlideshow(deps: SlideshowDeps, initialIntervalMs: number, options: SlideshowOptions = {}): Slideshow {
  const timers = deps.timers ?? defaultTimers
  const listeners = new Set<() => void>()

  let arrange: Arrange = deps.arrange ?? identity
  let base: readonly PlaylistEntry[] = []
  let entries: readonly PlaylistEntry[] = []
  let pass = 0
  let startId = options.startId ?? null
  let intervalMs = Math.max(MIN_INTERVAL_MS, initialIntervalMs)
  let cursor = 0
  let failed = new Set<string>()
  let started = false
  let paused = false
  let handle: unknown = null
  let snapshot: SlideshowSnapshot = EMPTY
  let nextRef: NextRef | null = null
  // The next pass's order, kept so the end of a pass does not sort again on every refresh.
  let nextOrder: { pass: number; base: readonly PlaylistEntry[]; order: readonly PlaylistEntry[] } | null = null

  const emit = () => {
    for (const l of [...listeners]) l()
  }

  const slideOf = (list: readonly PlaylistEntry[], index: number, uri: string): Slide => {
    const e = list[index]
    return { id: e.id, uri, caption: e.caption }
  }

  const orderOfNextPass = (): readonly PlaylistEntry[] => {
    if (!nextOrder || nextOrder.pass !== pass + 1 || nextOrder.base !== base) {
      nextOrder = { pass: pass + 1, base, order: arrange(base, pass + 1) }
    }
    return nextOrder.order
  }

  /** Recompute current and next from the cursor; notify only when either changed. */
  function refresh(): void {
    const cur = firstPlayable(entries, cursor, deps.resolveUri, failed)
    let next: SlideshowSnapshot = EMPTY
    nextRef = null
    if (cur) {
      cursor = cur.index
      const curId = entries[cur.index].id
      let nextSlide: Slide | null = null
      const inPass = firstPlayableAfter(entries, cur.index + 1, deps.resolveUri, failed)
      if (inPass) {
        nextRef = { index: inPass.index, order: null }
        nextSlide = slideOf(entries, inPass.index, inPass.uri)
      } else {
        // The pass is over: the next photo opens the next pass, in its own order (never the photo already showing).
        const order = orderOfNextPass()
        const first = firstPlayable(order, 0, deps.resolveUri, new Set([...failed, curId]))
        if (first) {
          nextRef = { index: first.index, order }
          nextSlide = slideOf(order, first.index, first.uri)
        }
      }
      next = { current: slideOf(entries, cur.index, cur.uri), next: nextSlide }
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
    if (nextRef) {
      if (nextRef.order) {
        pass += 1
        entries = nextRef.order
        nextOrder = null
      }
      cursor = nextRef.index
    }
    refresh()
    arm()
  }

  /** Take `next` as the playlist (in the current arrangement); the photo on screen stays when it can. */
  function apply(nextBase: readonly PlaylistEntry[]): void {
    const prevId = snapshot.current?.id ?? null
    const before = snapshot
    const arranged = arrange(nextBase, pass)
    if (startId !== null && arranged.length > 0) {
      // First real playlist: resume where the last overlay stopped, when that photo is still there.
      const i = arranged.findIndex((e) => e.id === startId)
      cursor = i >= 0 ? i : 0
      startId = null
    } else {
      cursor = reconcileStart(entries, prevId, arranged)
    }
    const ids = new Set(nextBase.map((e) => e.id))
    failed = new Set([...failed].filter((id) => ids.has(id)))
    base = nextBase
    entries = arranged
    nextOrder = null
    refresh()
    // The photo on screen changed (removed, or the list was empty): it gets a fresh interval.
    if (snapshot.current?.id !== before.current?.id || handle === null) arm()
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: () => snapshot,
    setEntries: apply,
    setArrange(next) {
      if (next === arrange) return
      arrange = next
      apply(base)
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
      if (!entries.some((e) => e.id === id) && !base.some((e) => e.id === id)) return
      failed.add(id)
      const wasCurrent = snapshot.current?.id === id
      refresh()
      if (wasCurrent) arm()
      else if (handle === null) arm()
    },
  }
}
