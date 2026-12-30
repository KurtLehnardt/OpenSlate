import { useEffect } from 'react'

let count = 0

/** Whether text that was typed and not saved is anywhere in the app. */
export const hasUnsavedInput = (): boolean => count > 0

/**
 * A screen or pane with an input says here that it holds text nobody has saved. While one does, the app does not go back
 * to Today (docs/specs/today-screen.md 7). Modelled on hooks/usePresented.ts. Forms in a Modal need not call it: an open
 * Modal keeps the app where it is.
 */
export function useUnsavedInput(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return
    count += 1
    return () => void (count -= 1)
  }, [dirty])
}
