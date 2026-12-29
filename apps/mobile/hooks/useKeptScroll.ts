import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react'
import type { NativeScrollEvent, NativeSyntheticEvent, ScrollView } from 'react-native'

export interface KeptScroll {
  ref: RefObject<ScrollView | null>
  onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => void
  onContentSizeChange: (width: number, height: number) => void
  scrollEventThrottle: number
}

/**
 * Keeps the place of a ScrollView in a Modal that hides for a moment (`away`), as for the PIN pad. A hidden Modal takes
 * its content away, so the ScrollView that comes back is a new one, at the top. Spread the result onto it.
 */
export function useKeptScroll(away: boolean): KeptScroll {
  const ref = useRef<ScrollView | null>(null)
  const last = useRef({ y: 0, height: 0 })
  /** The place to go back to. Null: there is nothing to do. */
  const kept = useRef<{ y: number; height: number } | null>(null)

  // Taken over at once, because a view that goes away can still report the top.
  useLayoutEffect(() => {
    if (away) kept.current = last.current
  }, [away])

  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, layoutMeasurement } = e.nativeEvent
    last.current = { y: contentOffset.y, height: layoutMeasurement.height }
  }, [])
  // The new content has no height before this, and iOS cannot scroll in it.
  const onContentSizeChange = useCallback((_width: number, height: number) => {
    const place = kept.current
    if (!place || height <= 0) return
    kept.current = null
    // The keyboard may have been up, which makes room below the end.
    const y = Math.min(place.y, Math.max(0, height - place.height))
    last.current = { ...place, y }
    if (y > 0) ref.current?.scrollTo({ y, animated: false })
  }, [])
  return { ref, onScroll, onContentSizeChange, scrollEventThrottle: 16 }
}
