'use client'

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { getQueueLength } from '@/lib/offline-queue'

function subscribe(callback: () => void) {
  window.addEventListener('online', callback)
  window.addEventListener('offline', callback)
  return () => {
    window.removeEventListener('online', callback)
    window.removeEventListener('offline', callback)
  }
}

function getSnapshot() {
  return navigator.onLine
}

function getServerSnapshot() {
  return true
}

export function useOnlineStatus() {
  const isOnline = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
  const [queueLen, setQueueLen] = useState(0)

  const refreshQueueLength = useCallback(async () => {
    try {
      const len = await getQueueLength()
      setQueueLen(len)
    } catch {
      // IndexedDB not available
    }
  }, [])

  useEffect(() => {
    refreshQueueLength()
  }, [isOnline, refreshQueueLength])

  return { isOnline, queueLength: queueLen, refreshQueueLength }
}
