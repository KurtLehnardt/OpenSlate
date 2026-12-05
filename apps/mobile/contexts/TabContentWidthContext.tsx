import { createContext, useContext } from 'react'

/**
 * Width available to tab screens: the window minus the left rail when the
 * rail is shown, else the window. Provided by the (tabs) layout so a view's
 * first frame starts from the real content width instead of the (wider)
 * window width. null outside the tabs, so callers fall back to the window.
 */
export const TabContentWidthContext = createContext<number | null>(null)

export function useTabContentWidth(): number | null {
  return useContext(TabContentWidthContext)
}
