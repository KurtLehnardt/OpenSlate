import { useEffect } from 'react'
import NetInfo from '@react-native-community/netinfo'
import { useQueryClient } from '@tanstack/react-query'
import { flushOfflineQueue } from '../lib/offline-queue'

/**
 * Listens for network connectivity changes.
 * When connection is restored, flushes the offline mutation queue.
 */
export function useNetworkSync() {
  const queryClient = useQueryClient()

  useEffect(() => {
    let wasOffline = false

    const unsubscribe = NetInfo.addEventListener(state => {
      const isConnected = state.isConnected && state.isInternetReachable

      if (isConnected && wasOffline) {
        // Connection restored — flush pending mutations
        flushOfflineQueue().then(({ synced }) => {
          if (synced > 0) {
            // Invalidate all queries to refresh from server
            queryClient.invalidateQueries()
          }
        })
      }

      wasOffline = !isConnected
    })

    return () => unsubscribe()
  }, [queryClient])
}
