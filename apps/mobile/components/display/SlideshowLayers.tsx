import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { Animated, Easing, StyleSheet, View, type LayoutChangeEvent } from 'react-native'
import { Image } from 'expo-image'
import { incomingSlot, initialLayers, isLibraryUri, layersReducer, libraryStallMs, videoLayerLingers } from '../../lib/screensaver/layers'
import { REST_PATH, motionPath, type MotionPath, type Size } from '../../lib/screensaver/photo-motion'
import { CROSSFADE_FINISH_MS } from '../../lib/screensaver/motion'
import type { PhotoMotion } from '../../lib/screensaver/settings'
import type { Slide } from '../../lib/screensaver/slideshow'
import { VideoLayer } from './VideoLayer'

interface SlideshowLayersProps {
  /** The photo to show. */
  current: Slide
  /** The one photo to prepare behind it (null: none). */
  next: Slide | null
  /** Crossfade length; 0 swaps in one frame (Reduce Motion). */
  fadeMs: number
  /** A photo could not be decoded (or a video loaded): the scheduler skips it. */
  onFailed: (id: string) => void
  /** Videos: sound off, as the toggle says. */
  muted: boolean
  /** Videos play (false with Reduce Motion). */
  playVideos: boolean
  /** A video reached its end. */
  onVideoEnded: (id: string) => void
  /** How a photo moves while it shows (already None with Reduce Motion). Videos never move. Defaults to None. */
  motion?: PhotoMotion
  /** How long one photo's motion runs: its interval plus the fade into it. */
  motionMs?: number
  /** The slideshow interval: a Photos library photo that has not appeared by the end of it is skipped (libraryStallMs). */
  intervalMs?: number
}

const NO_SIZE: Size = { width: 0, height: 0 }

/**
 * The transform of a photo layer, driven by `progress` (0 to 1) alone: scale and both
 * offsets are interpolations of the one value, so one native animation moves the photo.
 * Everything in it is an Animated node; no plain number is mixed in (Fabric ignores a
 * React-sent transform once a native-driven one is attached to the same view).
 */
function motionTransform(progress: Animated.Value, path: MotionPath) {
  const between = (from: number, to: number) => progress.interpolate({ inputRange: [0, 1], outputRange: [from, to], extrapolate: 'clamp' })
  return [
    { translateX: between(path.from.x, path.to.x) },
    { translateY: between(path.from.y, path.to.y) },
    { scale: between(path.from.scale, path.to.scale) },
  ]
}

/**
 * The transform of one layer, or null for none. It is rebuilt only when this layer's photo, the
 * motion, the size or `rest` changes (never on a clock tick, never because the other layer changed).
 *
 * `rest` is a path that goes from the photo as shown to the photo as shown: it keeps the Animated
 * transform on the view with the identity pose. It is used wherever a photo must not move but the view
 * has (or may get) an Animated transform. On Fabric, once Animated has written a view's transform
 * React's own transform is ignored for that view for good (RCTViewComponentView.mm:301-303), so an
 * Animated transform must never be taken off a layer that has moved: the identity is written through it.
 */
function useSlotTransform(progress: Animated.Value, slideId: string | null, motion: PhotoMotion, size: Size, rest: boolean) {
  const path = useMemo(
    () => (slideId === null ? null : rest ? REST_PATH : motionPath(motion, slideId, size)),
    [slideId, motion, size.width, size.height, rest]
  )
  return useMemo(() => (path ? motionTransform(progress, path) : null), [path, progress])
}

/**
 * Two full-screen image layers. The front one shows the current photo; the
 * back one holds ONLY the next photo, loaded and decoded at screen size while
 * hidden (expo-image enforceEarlyResizing), so the crossfade has nothing to
 * wait for. After the fade the old front layer is reused for the new "next".
 * That is the whole memory story: two screen-size bitmaps, whatever the
 * length of the playlist and however many hours it runs. Nothing goes to
 * expo-image's memory or disk cache (cachePolicy 'none'; the files are local).
 *
 * Which photo sits in which layer, and when a loaded photo may fade in, is
 * decided by the tested reducer in lib/screensaver/layers.ts; this component
 * draws that state and plays the fade. The crossfade starts only when the
 * incoming layer reports THAT photo loaded (a late event from an earlier
 * photo is ignored); a photo that fails to load is reported and the scheduler
 * moves on.
 *
 * A crossfade that has begun is always finished, never taken back: when another
 * slide is asked for meanwhile (a swipe, two fast swipes, the timer), the layers
 * keep to the slide that is fading in, finish it quickly, and only then go to the
 * one asked for last. Dropping the half-shown photo made the old one jump back.
 */
export function SlideshowLayers({ current: wanted, next: wantedNext, fadeMs, onFailed, muted, playVideos, onVideoEnded, motion = 'none', motionMs = 20_000, intervalMs }: SlideshowLayersProps) {
  const [state, dispatch] = useReducer(layersReducer, initialLayers)
  // The slide the layers work on: the one asked for, except while a crossfade runs.
  const working = useRef({ current: wanted, next: wantedNext })
  if (!state.swapping) working.current = { current: wanted, next: wantedNext }
  const { current, next } = working.current
  const opacity = useRef([new Animated.Value(0), new Animated.Value(0)]).current
  // Photo motion: one 0-to-1 value per layer, and one native animation on it while that photo shows.
  const progress = useRef([new Animated.Value(0), new Animated.Value(0)]).current
  // What the effects below read, so a change of motion or interval never restarts a fade.
  const motionRef = useRef({ motion, motionMs })
  motionRef.current = { motion, motionMs }
  // The layer's size, reported once by layout (the photo is shown cover, so the layer is what must stay covered).
  const [size, setSize] = useState<Size>(NO_SIZE)
  const sizeRef = useRef(size)
  sizeRef.current = size
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout
    setSize((s) => (s.width === width && s.height === height ? s : { width, height }))
  }
  // A layer that has ever had motion keeps its Animated transform for good (see useSlotTransform): turned off, it holds the identity.
  const moved = useRef(false)
  if (motion !== 'none') moved.current = true
  // Motion turned on while a photo is already showing: that photo has no run (it started at rest), so it stays at rest until the next one.
  const prevMotion = useRef(motion)
  const restId = useRef<string | null>(null)
  if (prevMotion.current !== motion) {
    if (prevMotion.current === 'none') restId.current = state.slots[state.front]?.id ?? null
    prevMotion.current = motion
  }
  // Once another photo is in front the hold is over: the photo comes back later with its motion, never snapped to rest again.
  if (restId.current !== null && state.slots[state.front]?.id !== restId.current) restId.current = null
  const holdRest = (i: 0 | 1) => (motion === 'none' && moved.current) || (i === state.front && state.slots[i] !== null && state.slots[i]?.id === restId.current)
  const transforms = [
    useSlotTransform(progress[0], state.slots[0]?.id ?? null, motion, size, holdRest(0)),
    useSlotTransform(progress[1], state.slots[1]?.id ?? null, motion, size, holdRest(1)),
  ]
  // The motion stops at once when it is turned off (Reduce Motion came on): the identity is written through the transform above.
  useEffect(() => {
    if (motion !== 'none') return
    for (const v of progress) {
      v.stopAnimation()
      v.setValue(0)
    }
  }, [motion, progress])

  // Only photos go in the image layers; the next slide is prepared only when it is a photo.
  const nextPhoto = next && next.kind === 'photo' ? next : null
  // Put the right photos in the layers. A video current is drawn by the video layer below.
  useEffect(() => {
    if (current.kind === 'video') dispatch({ type: 'syncVideo', next: nextPhoto })
    else dispatch({ type: 'sync', current, next: nextPhoto })
  }, [current, nextPhoto, state.swapping, state.front])

  // The video layer: the current video, or the one just left until the photo after it is in front.
  const [lastVideo, setLastVideo] = useState<Slide | null>(null)
  // The kind of the slide before the current one, and (fixed when a video becomes current) whether that was a video.
  const prevKind = useRef<'photo' | 'video' | null>(null)
  const mount = useRef<{ id: string | null; instant: boolean }>({ id: null, instant: false })
  if (current.kind !== 'video') {
    // Left for a photo: when the video comes back it fades in like any other, also while its layer is still fading out.
    mount.current = { id: null, instant: false }
  } else if (mount.current.id !== current.id) {
    // A video that follows a video starts opaque on black: a fade would show the old photo underneath.
    mount.current = { id: current.id, instant: prevKind.current === 'video' }
  }
  useEffect(() => {
    if (current.kind === 'video') setLastVideo(current)
    else if (state.slots[state.front]?.id === current.id) setLastVideo(null)
  }, [current, state.slots, state.front])
  useEffect(() => {
    prevKind.current = current.kind
  }, [current.id, current.kind])
  const lingering = videoLayerLingers(lastVideo, current, state)
  const videoSlide = current.kind === 'video' ? current : lingering ? lastVideo : null
  // The video that has faded in completely, so nothing of the photo layers shows behind it.
  const coveringVideo = useRef<string | null>(null)
  const videoSlideId = videoSlide?.id ?? null
  // Forgotten with its layer: the same video fades in afresh the next time.
  useEffect(() => () => void (coveringVideo.current = null), [videoSlideId])

  // A Photos library photo whose turn it is but that has not appeared (its iCloud download failed or stalled: expo-image's
  // PhotoKit loader then reports neither a load nor an error) is skipped just before its interval ends, so it is marked
  // failed instead of being tried again every pass. Files in the app's own storage load at once and are left as they always were.
  const wantedShown = state.slots[state.front]?.id === wanted.id
  const waitingLibraryPhoto = wanted.kind === 'photo' && isLibraryUri(wanted.uri) && !wantedShown
  const stallMs = libraryStallMs(intervalMs)
  const onFailedRef = useRef(onFailed)
  onFailedRef.current = onFailed
  useEffect(() => {
    if (!waitingLibraryPhoto) return
    const id = wanted.id
    const t = setTimeout(() => onFailedRef.current(id), stallMs)
    return () => clearTimeout(t)
  }, [waitingLibraryPhoto, wanted.id, stallMs])

  // The incoming photo is loaded: fade it in. The old photo stays fully visible underneath until the new one is opaque: no dip to black.
  const incoming = current.kind === 'video' ? null : incomingSlot(state, current)
  const front = state.front
  const finishFade = useRef<() => void>(() => {})
  useEffect(() => {
    if (incoming === null) return
    let finished = false
    dispatch({ type: 'swapStart' })
    // The photo starts moving as it starts to appear, and keeps moving until the next photo has taken over.
    const move = motionRef.current
    if (motionPath(move.motion, state.slots[incoming]?.id ?? '', sizeRef.current)) {
      progress[incoming].setValue(0)
      Animated.timing(progress[incoming], { toValue: 1, duration: move.motionMs, easing: Easing.linear, useNativeDriver: true }).start()
    }
    const done = () => {
      if (finished) return
      finished = true
      opacity[front].setValue(0)
      // The old photo is gone: its layer goes back to rest, ready for the next photo.
      progress[front].stopAnimation()
      progress[front].setValue(0)
      dispatch({ type: 'swapDone' })
    }
    if (fadeMs <= 0) {
      opacity[incoming].setValue(1)
      done()
      return
    }
    finishFade.current = done
    // Behind a video that covers everything the photo is there at once and only the video fades: with both half faded,
    // the photo from before the video would show through them.
    if (lingering && coveringVideo.current === lastVideo?.id) opacity[incoming].setValue(1)
    // The video fades out from here on. If it comes back it covers again only once it has faded in completely.
    coveringVideo.current = null
    Animated.timing(opacity[incoming], { toValue: 1, duration: fadeMs, useNativeDriver: true }).start((r) => {
      if (r.finished) done()
    })
    return () => {
      if (finished) return
      // Interrupted (Reduce Motion flipped, or the overlay closed): drop the half-faded layer and unlock the layers.
      opacity[incoming].stopAnimation()
      opacity[incoming].setValue(0)
      progress[incoming].stopAnimation()
      progress[incoming].setValue(0)
      dispatch({ type: 'swapCancel' })
    }
  }, [incoming, front, fadeMs, opacity, progress])

  // Another slide has been asked for during the crossfade: finish it quickly, from where it is. A video that fades out over it keeps its pace.
  const hurry = state.swapping && incoming !== null && !videoSlide && wanted.id !== current.id
  useEffect(() => {
    if (!hurry || incoming === null) return
    // The end of THIS fade: a late callback must not end one that began after it.
    const finish = finishFade.current
    Animated.timing(opacity[incoming], { toValue: 1, duration: CROSSFADE_FINISH_MS, useNativeDriver: true }).start((r) => {
      if (r.finished) finish()
    })
  }, [hurry, incoming, opacity])

  const layer = (i: 0 | 1) => {
    const slide = state.slots[i]
    if (!slide) return null
    return (
      <Animated.View
        key={i}
        // The front photo is on top, except while the other one fades in over it. So the order never changes at the end of a fade,
        // where the old photo's opacity (written by the native driver) and the order (a React commit) can arrive in different frames.
        style={[StyleSheet.absoluteFill, { opacity: opacity[i], zIndex: (i === front) === (incoming === null) ? 2 : 1 }]}
        pointerEvents="none"
      >
        {/* The motion lives on this view only (the fade above is on its own view): its transform is all Animated nodes. */}
        <Animated.View style={[StyleSheet.absoluteFill, transforms[i] && { transform: transforms[i] }]} pointerEvents="none" testID={`slideshow-motion-${i}`}>
          <Image
            source={{ uri: slide.uri }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            cachePolicy="none"
            recyclingKey={slide.id}
            enforceEarlyResizing
            transition={0}
            onLoad={(e) => dispatch({ type: 'loaded', slot: i, uri: e.source?.url ?? slide.uri })}
            onError={() => onFailed(slide.id)}
            accessible={false}
          />
        </Animated.View>
      </Animated.View>
    )
  }

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" onLayout={onLayout} testID="slideshow-layers">
      {layer(0)}
      {layer(1)}
      {videoSlide && (
        <VideoLayer
          key={videoSlide.id}
          slide={videoSlide}
          muted={muted}
          play={playVideos}
          // A lone video loops: there is no next slide to move to.
          loop={next === null}
          instant={mount.current.id === videoSlide.id && mount.current.instant}
          fadeMs={fadeMs}
          // The slide is a photo now: pause the video at once. It fades out once that photo has loaded.
          leaving={current.kind !== 'video'}
          fadeOut={current.kind !== 'video' && incoming !== null}
          onEnded={onVideoEnded}
          onFailed={onFailed}
          onCovering={() => {
            coveringVideo.current = videoSlide.id
          }}
          onGone={() => setLastVideo(null)}
        />
      )}
    </View>
  )
}
