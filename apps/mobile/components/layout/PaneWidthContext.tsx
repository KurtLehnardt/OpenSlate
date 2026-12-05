import { createContext, useContext } from 'react'

/**
 * Width of the pane a component is rendered in, provided by TwoPane. null when
 * not inside a pane, so callers fall back to the window width.
 */
export const PaneWidthContext = createContext<number | null>(null)

export function usePaneWidth(): number | null {
  return useContext(PaneWidthContext)
}
