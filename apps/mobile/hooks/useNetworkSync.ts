import { useEffect, useRef } from 'react'
import { AppState, AppStateStatus } from 'react-native'
import NetInfo from '@react-native-community/netinfo'
import { useQueryClient } from '@tanstack/react-query'
import { flushOfflineQueue, getQueueStatus, refreshQueueStatus } from '../lib/offline-queue'

/** How often to retry deferred writes while the app is in the foreground. */
const RETRY_INTERVAL_MS = 60_000

/**
 * Keeps the offline queue draining.
 *
 * The queue only ever holds writes that failed to reach Supabase, so it is
 * usually empty. It is drained on:
 *  - app start,
 *  - any NetInfo event that reports connectivity (not just an offline->online
 *    transition — the previous version listened for the transition only, so a
 *    device that was already online when a write failed never retried),
 *  - return to foreground,
 *  - a timer, so backoff windows expire while the user keeps the app open.
 */
export function useNetworkSync() {
  const queryClient = useQueryClient()
  const isConnectedRef = useRef(true)

  useEffect(() => {
    let cancelled = false

    const drain = async () => {
      if (cancelled) return
      if (getQueueStatus().pending === 0) return
      const { synced } = await flushOfflineQueue()
      if (!cancelled && synced > 0) {
        // Pull the authoritative rows back down now that writes landed.
        queryClient.invalidateQueries()
      }
    }

    // Publish the initial counts and attempt a drain on cold start.
    void refreshQueueStatus().then(drain)

    const unsubscribeNetInfo = NetInfo.addEventListener((state) => {
      const isConnected = !!state.isConnected && state.isInternetReachable !== false
      isConnectedRef.current = isConnected
      if (isConnected) void drain()
    })

    const handleAppStateChange = (state: AppStateStatus) => {
      if (state === 'active' && isConnectedRef.current) void drain()
    }
    const appStateSubscription = AppState.addEventListener('change', handleAppStateChange)

    const interval = setInterval(() => {
      if (isConnectedRef.current) void drain()
    }, RETRY_INTERVAL_MS)

    return () => {
      cancelled = true
      unsubscribeNetInfo()
      appStateSubscription.remove()
      clearInterval(interval)
    }
  }, [queryClient])
}
