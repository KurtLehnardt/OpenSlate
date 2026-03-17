'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'

type ConnectionState = 'connected' | 'reconnecting' | 'disconnected'

const stateConfig: Record<ConnectionState, { color: string; label: string }> = {
  connected: { color: 'bg-green-500', label: 'Connected' },
  reconnecting: { color: 'bg-yellow-500', label: 'Reconnecting' },
  disconnected: { color: 'bg-red-500', label: 'Disconnected' },
}

export function ConnectionStatus() {
  const [state, setState] = useState<ConnectionState>('disconnected')

  useEffect(() => {
    const supabase = createClient()

    // Subscribe to a heartbeat channel to track connection state
    const channel = supabase.channel('connection-status')

    channel
      .on('system', { event: '*' } as any, () => {
        // system events handled via subscribe callback
      })
      .subscribe((status) => {
        switch (status) {
          case 'SUBSCRIBED':
            setState('connected')
            break
          case 'CHANNEL_ERROR':
          case 'TIMED_OUT':
            setState('disconnected')
            break
          case 'CLOSED':
            setState('disconnected')
            break
          default:
            setState('reconnecting')
            break
        }
      })

    return () => {
      supabase.removeChannel(channel)
    }
  }, [])

  const { color, label } = stateConfig[state]

  return (
    <div className="flex items-center gap-1.5" title={label}>
      <span className={`inline-block size-2 rounded-full ${color}`} />
      <span className="sr-only">{label}</span>
    </div>
  )
}
