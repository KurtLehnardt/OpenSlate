'use client'

import { useEffect, useRef, useMemo } from 'react'
import { createClient } from '@/lib/supabase/client'
import type { RealtimeChannel } from '@supabase/supabase-js'

interface UseRealtimeOptions {
  table: string
  filter?: string // e.g., 'household_id=eq.xxx'
  onInsert?: (payload: any) => void
  onUpdate?: (payload: any) => void
  onDelete?: (payload: any) => void
  enabled?: boolean
}

export function useRealtime({
  table,
  filter,
  onInsert,
  onUpdate,
  onDelete,
  enabled = true,
}: UseRealtimeOptions) {
  const channelRef = useRef<RealtimeChannel | null>(null)
  const channelSuffix = useMemo(() => Math.random().toString(36).slice(2, 10), [])

  useEffect(() => {
    if (!enabled) return

    const supabase = createClient()

    const channelConfig: any = {
      event: '*',
      schema: 'public',
      table,
    }
    if (filter) {
      channelConfig.filter = filter
    }

    const channel = supabase
      .channel(`${table}-${filter || 'all'}-${channelSuffix}`)
      .on('postgres_changes', channelConfig, (payload) => {
        switch (payload.eventType) {
          case 'INSERT':
            onInsert?.(payload.new)
            break
          case 'UPDATE':
            onUpdate?.(payload.new)
            break
          case 'DELETE':
            onDelete?.(payload.old)
            break
        }
      })
      .subscribe()

    channelRef.current = channel

    return () => {
      supabase.removeChannel(channel)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table, filter, enabled, channelSuffix]) // intentionally exclude callbacks to avoid re-subscribing

  return channelRef
}
