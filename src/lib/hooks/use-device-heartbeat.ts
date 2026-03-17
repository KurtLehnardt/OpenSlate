'use client'

import { useEffect, useRef } from 'react'

const HEARTBEAT_INTERVAL = 5 * 60 * 1000 // 5 minutes

export function useDeviceHeartbeat() {
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => {
    const deviceToken =
      typeof window !== 'undefined'
        ? localStorage.getItem('skylite-device-token')
        : null

    if (!deviceToken) return

    async function sendHeartbeat() {
      try {
        await fetch('/api/devices/heartbeat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deviceToken }),
        })
      } catch {
        // Silently fail — device is likely offline
      }
    }

    // Send immediately on mount
    sendHeartbeat()

    // Then every 5 minutes
    intervalRef.current = setInterval(sendHeartbeat, HEARTBEAT_INTERVAL)

    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current)
      }
    }
  }, [])
}
