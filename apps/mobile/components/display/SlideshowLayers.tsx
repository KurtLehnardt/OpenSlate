import { useEffect, useReducer, useRef } from 'react'
import { Animated, StyleSheet, View } from 'react-native'
import { Image } from 'expo-image'
import { incomingSlot, initialLayers, layersReducer } from '../../lib/screensaver/layers'
import type { Slide } from '../../lib/screensaver/slideshow'

interface SlideshowLayersProps {
  /** The photo to show. */
  current: Slide
  /** The one photo to prepare behind it (null: none). */
  next: Slide | null
  /** Crossfade length; 0 swaps in one frame (Reduce Motion). */
  fadeMs: number
  /** A photo could not be decoded: the scheduler skips it. */
  onFailed: (id: string) => void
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
 */
export function SlideshowLayers({ current, next, fadeMs, onFailed }: SlideshowLayersProps) {
  const [state, dispatch] = useReducer(layersReducer, initialLayers)
  const opacity = useRef([new Animated.Value(0), new Animated.Value(0)]).current

  // Put the right photos in the layers.
  useEffect(() => {
    dispatch({ type: 'sync', current, next })
  }, [current, next, state.swapping, state.front])

  // The incoming photo is loaded: fade it in. The old photo stays fully visible underneath until the new one is opaque: no dip to black.
  const incoming = incomingSlot(state, current)
  const front = state.front
  useEffect(() => {
    if (incoming === null) return
    let finished = false
    dispatch({ type: 'swapStart' })
    const done = () => {
      finished = true
      opacity[front].setValue(0)
      dispatch({ type: 'swapDone' })
    }
    if (fadeMs <= 0) {
      opacity[incoming].setValue(1)
      done()
      return
    }
    Animated.timing(opacity[incoming], { toValue: 1, duration: fadeMs, useNativeDriver: true }).start((r) => {
      if (r.finished) done()
    })
    return () => {
      if (finished) return
      // Interrupted (the photo changed again, or Reduce Motion flipped): drop the half-faded layer and unlock the layers.
      opacity[incoming].stopAnimation()
      opacity[incoming].setValue(0)
      dispatch({ type: 'swapCancel' })
    }
  }, [incoming, front, fadeMs, opacity])

  const layer = (i: 0 | 1) => {
    const slide = state.slots[i]
    if (!slide) return null
    return (
      <Animated.View
        key={i}
        style={[StyleSheet.absoluteFill, { opacity: opacity[i], zIndex: i === front ? 1 : 2 }]}
        pointerEvents="none"
      >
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
    )
  }

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {layer(0)}
      {layer(1)}
    </View>
  )
}
