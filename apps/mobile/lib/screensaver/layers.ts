/**
 * The two image layers of the slideshow, as a pure reducer (#178). The view
 * (components/display/SlideshowLayers.tsx) only draws this state and plays the
 * fade; every decision about which photo goes in which layer, and when a
 * loaded photo may fade in, is made here and tested.
 *
 * One layer is in FRONT (the photo on screen), the other is BACK. The back
 * layer holds only the next photo (preloaded, hidden), or the current photo
 * while it loads behind (the first one, or after the playlist changed). After
 * the fade the layers swap roles, and the old front layer is refilled with
 * the new "next". So at most two photos are ever held, whatever the playlist.
 *
 * Videos (#179) are not drawn by these image layers: a video player lives in
 * its own layer above them (components/display/SlideshowLayers). While a video
 * is the current slide, 'syncVideo' only keeps the NEXT photo prepared in the
 * back layer; the front layer keeps the previous photo as the backdrop the
 * video fades in over. A video is never put in an image layer (expo-image
 * cannot decode it, and the slideshow would skip it as failed).
 *
 * A load event is accepted only for the photo the layer holds NOW. A late
 * event from an earlier photo (the layer was refilled while it loaded) must
 * not start a fade to a photo that has not loaded.
 */
import type { Slide } from './slideshow'

export type SlotIndex = 0 | 1

export interface LayersState {
  slots: readonly [Slide | null, Slide | null]
  front: SlotIndex
  /** Per layer: the uri key of the photo that reported it finished loading (null: none yet). */
  loaded: readonly [string | null, string | null]
  /** A fade is running: the back layer is not touched until it ends. */
  swapping: boolean
}

export type LayersAction =
  | { type: 'sync'; current: Slide; next: Slide | null }
  | { type: 'syncVideo'; next: Slide | null }
  | { type: 'loaded'; slot: SlotIndex; uri: string }
  | { type: 'swapStart' }
  | { type: 'swapDone' }
  | { type: 'swapCancel' }

export const initialLayers: LayersState = { slots: [null, null], front: 0, loaded: [null, null], swapping: false }

export const backOf = (front: SlotIndex): SlotIndex => (front === 0 ? 1 : 0)

/** A Photos library asset uri (iOS), which expo-image loads through PhotoKit (from iCloud when it has to). */
export const isLibraryUri = (uri: string): boolean => uri.startsWith('ph://')

/**
 * The longest a Photos library photo that is on turn may take to appear (an iCloud
 * download that stalls): after this the slideshow skips it, so it never waits on one.
 * The download starts earlier, while the photo before it shows (the hidden next layer).
 */
export const LIBRARY_PHOTO_LOAD_TIMEOUT_MS = 30_000

/** Reported this long before the interval ends, so the photo is marked failed before the slideshow moves on by itself. */
const STALL_MARGIN_MS = 250

/**
 * When a library photo on turn that has not appeared is reported failed:
 * LIBRARY_PHOTO_LOAD_TIMEOUT_MS, or just before the interval ends when that is sooner
 * (so a photo that never loads is marked failed, not tried again every pass). At least 1 s.
 */
export function libraryStallMs(intervalMs: number | undefined): number {
  const interval = typeof intervalMs === 'number' && Number.isFinite(intervalMs) && intervalMs > 0 ? intervalMs - STALL_MARGIN_MS : Infinity
  return Math.max(1000, Math.min(LIBRARY_PHOTO_LOAD_TIMEOUT_MS, interval))
}

/**
 * A key for a photo uri that survives how the platform reports it back:
 * percent-encoding, the scheme and any query differ, the last path segment (the
 * photo's file name, unique in the photos folder) does not.
 *
 * A Photos library uri (`ph://<asset id>/L0/001`) is keyed by the whole uri: its
 * last segment is the same for every asset, so it would let a late load event of
 * one library photo start the fade of another.
 */
export function uriKey(uri: string): string {
  const path = uri.split(/[?#]/)[0]
  if (isLibraryUri(path)) {
    try {
      return decodeURIComponent(path)
    } catch {
      return path
    }
  }
  const last = path.split('/').filter(Boolean).pop() ?? path
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

function put(state: LayersState, slot: SlotIndex, slide: Slide | null): LayersState {
  const cur = state.slots[slot]
  if (cur?.id === slide?.id && cur?.uri === slide?.uri) return state
  const slots: [Slide | null, Slide | null] = [state.slots[0], state.slots[1]]
  slots[slot] = slide
  const loaded: [string | null, string | null] = [state.loaded[0], state.loaded[1]]
  loaded[slot] = null // whatever loaded before belongs to the old photo
  return { ...state, slots, loaded }
}

export function layersReducer(state: LayersState, action: LayersAction): LayersState {
  switch (action.type) {
    case 'sync': {
      if (state.swapping) return state
      const back = backOf(state.front)
      if (state.slots[state.front]?.id === action.current.id) return put(state, back, action.next)
      if (state.slots[back]?.id === action.current.id) return state // preloaded: waiting to fade in
      return put(state, back, action.current)
    }
    case 'syncVideo': {
      if (state.swapping) return state
      return put(state, backOf(state.front), action.next)
    }
    case 'loaded': {
      const slide = state.slots[action.slot]
      if (!slide || uriKey(action.uri) !== uriKey(slide.uri)) return state // a late event from an earlier photo
      if (state.loaded[action.slot] === uriKey(slide.uri)) return state
      const loaded: [string | null, string | null] = [state.loaded[0], state.loaded[1]]
      loaded[action.slot] = uriKey(slide.uri)
      return { ...state, loaded }
    }
    case 'swapStart':
      return state.swapping ? state : { ...state, swapping: true }
    case 'swapCancel':
      return state.swapping ? { ...state, swapping: false } : state
    case 'swapDone': {
      if (!state.swapping) return state
      // The old photo stays loaded in its layer until the layer is refilled. The image reports a load only when its
      // source changes, so forgetting it here would leave that photo waiting for ever when it is the next one again.
      return { ...state, front: backOf(state.front), swapping: false }
    }
  }
}

/**
 * The layer to fade in: the back layer holds the current photo, that photo
 * has loaded, and it is not already in front. Null: nothing to do yet.
 */
export function incomingSlot(state: LayersState, current: Slide): SlotIndex | null {
  const back = backOf(state.front)
  const slide = state.slots[back]
  if (!slide || slide.id !== current.id) return null
  if (state.slots[state.front]?.id === current.id) return null
  return state.loaded[back] === uriKey(slide.uri) ? back : null
}

/**
 * The video layer is still needed after the slide moved on from a video to a
 * photo: until the photo is in front, the video layer fades out over it, so
 * the change is a crossfade and not a cut. `lastVideo` is the video that was
 * showing (null: none).
 */
export function videoLayerLingers(lastVideo: Slide | null, current: Slide, state: LayersState): boolean {
  if (!lastVideo || current.kind === 'video') return false
  return state.slots[state.front]?.id !== current.id
}
