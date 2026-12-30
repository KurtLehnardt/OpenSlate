/**
 * The toast of the Today screen. It stands above the page, so that it stays when the tile that asked for it draws
 * something else: "Plan it" on the dinner tile turns the suggestion into the planned dinner, and Undo is still there.
 */
import React, { createContext, useContext, type ReactNode } from 'react'
import { useAddedToast } from '../../hooks/useAddedToast'
import { PantryToast, type ToastMessage } from '../pantry/PantryToast'

const ShowToast = createContext<(toast: ToastMessage) => void>(() => {})
export const useTodayToast = () => useContext(ShowToast)

/** Fills a view that the toast can float in. */
export function TodayToasts({ children }: { children: ReactNode }) {
  const { toast, dismiss, showToast } = useAddedToast()
  return (
    <ShowToast.Provider value={showToast}>
      {children}
      <PantryToast toast={toast} onDismiss={dismiss} />
    </ShowToast.Provider>
  )
}
