import { useCallback, useState } from 'react'
import { useWindowDimensions, type LayoutChangeEvent } from 'react-native'

/**
 * Measured width of a container. Starts at `initialWidth` (e.g. the enclosing
 * pane's width) or else the window width, and updates from onLayout, so views
 * inside panes or a sidebar see their container, not the window. Attach the
 * returned handler to the container's `onLayout`.
 */
export function useLayoutWidth(initialWidth?: number): [number, (e: LayoutChangeEvent) => void] {
  const { width: windowWidth } = useWindowDimensions()
  const [measured, setMeasured] = useState<number | null>(null)
  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width
    setMeasured((prev) => (prev === w ? prev : w))
  }, [])
  return [measured ?? initialWidth ?? windowWidth, onLayout]
}
