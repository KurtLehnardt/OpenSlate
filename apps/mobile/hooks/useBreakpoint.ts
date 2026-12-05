import { useWindowDimensions } from 'react-native'
import { breakpoint, type Breakpoint } from '../lib/layout'

/** Window-level width and breakpoint. Use useLayoutWidth for container-level. */
export function useBreakpoint(): { width: number; breakpoint: Breakpoint } {
  const { width } = useWindowDimensions()
  return { width, breakpoint: breakpoint(width) }
}
