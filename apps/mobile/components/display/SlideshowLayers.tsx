import { useEffect, useRef, useState } from 'react'
import { Animated, StyleSheet, View } from 'react-native'
import { Image } from 'expo-image'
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

type Slots = [Slide | null, Slide | null]

/**
 * Two full-screen image layers. The front one shows the current photo; the
 * back one holds ONLY the next photo, loaded and decoded at screen size while
 * hidden (expo-image enforceEarlyResizing), so the crossfade has nothing to
 * wait for. After the fade the old front layer is reused for the new "next".
 * That is the whole memory story: two screen-size bitmaps, whatever the
 * length of the playlist and however many hours it runs. Nothing goes to
 * expo-image's memory or disk cache (cachePolicy 'none'; the files are local).
 *
 * The crossfade starts only when the incoming layer reports it loaded, so a
 * slow decode never shows a half-drawn photo; a photo that fails to load is
 * reported and the scheduler moves on.
 */
export function SlideshowLayers({ current, next, fadeMs, onFailed }: SlideshowLayersProps) {
  const [slots, setSlots] = useState<Slots>([null, null])
  const [front, setFront] = useState<0 | 1>(0)
  const [loaded, setLoaded] = useState<[string | null, string | null]>([null, null])
  const opacity = useRef([new Animated.Value(0), new Animated.Value(0)]).current
  const swapping = useRef(false)
  const back = front === 0 ? 1 : 0

  const setSlot = (i: 0 | 1, slide: Slide | null) =>
    setSlots((s) => {
      if ((s[i]?.id ?? null) === (slide?.id ?? null) && s[i]?.uri === slide?.uri) return s
      const copy: Slots = [s[0], s[1]]
      copy[i] = slide
      return copy
    })

  // Put the right photos in the layers.
  useEffect(() => {
    if (slots[front]?.id === current.id) {
      // Showing the current photo: the back layer prepares the next one.
      if (!swapping.current) setSlot(back, next)
    } else if (slots[back]?.id !== current.id) {
      // The current photo is in neither layer (the first one, or the list changed): load it behind.
      if (!swapping.current) setSlot(back, current)
    }
  }, [current, next, slots, front, back])

  // The incoming photo is loaded: show it.
  const incomingReady = slots[back]?.id === current.id && loaded[back] === current.id && slots[front]?.id !== current.id
  useEffect(() => {
    if (!incomingReady || swapping.current) return
    swapping.current = true
    const done = () => {
      opacity[front].setValue(0)
      swapping.current = false
      setFront(back)
    }
    if (fadeMs <= 0) {
      opacity[back].setValue(1)
      done()
      return
    }
    // The old photo stays fully visible underneath until the new one is opaque: no dip to black.
    Animated.timing(opacity[back], { toValue: 1, duration: fadeMs, useNativeDriver: true }).start(({ finished }) => {
      if (finished) done()
      else swapping.current = false
    })
    return () => {
      opacity[back].stopAnimation()
    }
  }, [incomingReady, front, back, fadeMs, opacity])

  const layer = (i: 0 | 1) => {
    const slide = slots[i]
    if (!slide) return null
    return (
      <Animated.View key={i} style={[StyleSheet.absoluteFill, { opacity: opacity[i], zIndex: i === front ? 1 : 2 }]} pointerEvents="none">
        <Image
          source={{ uri: slide.uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          cachePolicy="none"
          recyclingKey={slide.id}
          enforceEarlyResizing
          transition={0}
          onLoad={() => setLoaded((l) => (l[i] === slide.id ? l : i === 0 ? [slide.id, l[1]] : [l[0], slide.id]))}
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
