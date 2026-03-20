import { useEffect, useRef } from 'react'
import { AppState, AppStateStatus } from 'react-native'
import { useQueryClient } from '@tanstack/react-query'
import { RealtimeChannel } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { useHousehold } from '../contexts/HouseholdContext'

/**
 * Manages Supabase Realtime subscriptions.
 * - Subscribes to postgres_changes for household data
 * - RLS handles scoping (no client-side filter needed)
 * - Connects on foreground, disconnects on background
 * - Debounces query invalidation (100ms)
 */
export function useRealtime() {
  const queryClient = useQueryClient()
  const { household } = useHousehold()
  const channelRef = useRef<RealtimeChannel | null>(null)
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const invalidateWithDebounce = (queryKeys: string[]) => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current)
    }
    debounceTimerRef.current = setTimeout(() => {
      queryKeys.forEach(key => {
        queryClient.invalidateQueries({ queryKey: [key] })
      })
    }, 100)
  }

  const subscribe = () => {
    if (!household?.id || channelRef.current) return

    const channel = supabase
      .channel(`household-${household.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'events' }, () => {
        invalidateWithDebounce(['events', 'synced-events'])
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, () => {
        invalidateWithDebounce(['tasks'])
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_completions' }, () => {
        invalidateWithDebounce(['tasks', 'rewards'])
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lists' }, () => {
        invalidateWithDebounce(['lists'])
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'list_items' }, () => {
        invalidateWithDebounce(['lists'])
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meals' }, () => {
        invalidateWithDebounce(['meals'])
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'members' }, () => {
        invalidateWithDebounce(['members', 'household'])
      })
      .subscribe()

    channelRef.current = channel
  }

  const unsubscribe = () => {
    if (channelRef.current) {
      supabase.removeChannel(channelRef.current)
      channelRef.current = null
    }
  }

  useEffect(() => {
    subscribe()

    const handleAppStateChange = (state: AppStateStatus) => {
      if (state === 'active') {
        subscribe()
        // Refetch stale queries when coming back to foreground
        queryClient.invalidateQueries()
      } else if (state === 'background') {
        unsubscribe()
      }
    }

    const subscription = AppState.addEventListener('change', handleAppStateChange)

    return () => {
      subscription.remove()
      unsubscribe()
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current)
      }
    }
  }, [household?.id])
}
