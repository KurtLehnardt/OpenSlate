import { useCallback, useEffect, useRef } from 'react'
import { AppState } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { createDuePoller, createPoller, isForegroundTransition } from '../lib/external-calendar/refresh'

/**
 * Keeps device events fresh (R7): `refetch` runs when the app returns to the
 * foreground, when the screen comes into view, and every five minutes while
 * the screen is visible (expo-calendar has no change notification).
 * With `due` the poll is createDuePoller's: it leaves out what another screen has read in the meantime. Keep it stable.
 */
export function useExternalRefresh(refetch: () => unknown, enabled: boolean, due?: Parameters<typeof createDuePoller>[0]): void {
  const refetchRef = useRef(refetch)
  useEffect(() => {
    refetchRef.current = refetch
  }, [refetch])

  useEffect(() => {
    if (!enabled) return
    let previous = AppState.currentState
    const subscription = AppState.addEventListener('change', (next) => {
      if (isForegroundTransition(previous, next)) void refetchRef.current()
      previous = next
    })
    return () => subscription.remove()
  }, [enabled])

  // The callback must be stable: a new one each render would restart the poll each render.
  useFocusEffect(
    useCallback(() => {
      if (!enabled) return
      const poller = due ? createDuePoller(due) : createPoller(() => void refetchRef.current())
      poller.start()
      return () => poller.stop()
    }, [enabled, due])
  )
}
