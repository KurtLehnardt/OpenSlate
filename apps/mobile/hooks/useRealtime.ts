import { useEffect, useRef } from 'react'
import { AppState, AppStateStatus } from 'react-native'
import { useQueryClient } from '@tanstack/react-query'
import { RealtimeChannel } from '@supabase/supabase-js'
import { db } from '../lib/supabase'
import { useHousehold } from '../contexts/HouseholdContext'
import { logError } from '../lib/logger'

/**
 * Query key prefixes owned by each realtime table.
 *
 * These must match the keys actually used in `hooks/queries/*`:
 *   ['events', householdId, start, end]   ['event', id]
 *   ['tasks', householdId]                ['star-balances', householdId]
 *   ['lists', householdId]                ['list-detail', listId]
 *   ['meals', householdId, start, end]
 *   ['recipes', householdId]              ['recipe', id]
 *   ['rewards', householdId]              ['reward-redemptions', householdId]
 */
const TABLE_QUERY_KEYS: Record<string, string[]> = {
  events: ['events', 'event'],
  synced_events: ['events'],
  tasks: ['tasks', 'star-balances'],
  task_completions: ['tasks', 'star-balances', 'rewards', 'reward-redemptions'],
  lists: ['lists'],
  list_items: ['lists', 'list-detail'],
  meals: ['meals'],
  recipes: ['recipes', 'recipe', 'meals'],
  rewards: ['rewards'],
  reward_redemptions: ['rewards', 'reward-redemptions', 'star-balances'],
}

/** Tables whose changes live in HouseholdContext rather than TanStack Query. */
const HOUSEHOLD_CONTEXT_TABLES = ['members', 'households']

/**
 * Manages Supabase Realtime subscriptions.
 * - Subscribes to postgres_changes for household data
 * - RLS handles scoping (no client-side filter needed)
 * - Connects on foreground, disconnects on background
 * - Debounces query invalidation (100ms), accumulating keys across events
 */
export function useRealtime() {
  const queryClient = useQueryClient()
  const { household, refetch } = useHousehold()
  const channelRef = useRef<RealtimeChannel | null>(null)
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingKeysRef = useRef<Set<string>>(new Set())
  const householdDirtyRef = useRef(false)
  const refetchRef = useRef(refetch)

  // Kept in a ref so that a new `refetch` identity does not tear down and
  // rebuild the realtime channel.
  useEffect(() => {
    refetchRef.current = refetch
  }, [refetch])

  useEffect(() => {
    const pendingKeys = pendingKeysRef.current

    const invalidateWithDebounce = (queryKeys: string[]) => {
      // Accumulate rather than replace: the previous implementation kept a
      // single timer and overwrote the pending key list, so a burst of changes
      // across different tables only refreshed the last one.
      queryKeys.forEach((key) => pendingKeys.add(key))

      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current)
      debounceTimerRef.current = setTimeout(() => {
        const keys = Array.from(pendingKeys)
        pendingKeys.clear()
        keys.forEach((key) => {
          queryClient.invalidateQueries({ queryKey: [key] })
        })
        if (householdDirtyRef.current) {
          householdDirtyRef.current = false
          void refetchRef.current()
        }
      }, 100)
    }

    const markHouseholdDirty = () => {
      householdDirtyRef.current = true
      invalidateWithDebounce([])
    }

    const subscribe = () => {
      if (!household?.id || channelRef.current) return

      let channel = db.channel(`household-${household.id}`)

      for (const [table, keys] of Object.entries(TABLE_QUERY_KEYS)) {
        channel = channel.on(
          'postgres_changes',
          { event: '*', schema: 'public', table },
          () => invalidateWithDebounce(keys)
        )
      }

      for (const table of HOUSEHOLD_CONTEXT_TABLES) {
        channel = channel.on(
          'postgres_changes',
          { event: '*', schema: 'public', table },
          markHouseholdDirty
        )
      }

      channelRef.current = channel.subscribe((subscriptionStatus, err) => {
        if (subscriptionStatus === 'CHANNEL_ERROR' || subscriptionStatus === 'TIMED_OUT') {
          logError('realtime', err ?? new Error(subscriptionStatus), {
            householdId: household.id,
            status: subscriptionStatus,
          })
        }
      })
    }

    const unsubscribe = () => {
      if (channelRef.current) {
        db.removeChannel(channelRef.current)
        channelRef.current = null
      }
    }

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
        debounceTimerRef.current = null
      }
      pendingKeys.clear()
    }
  }, [household?.id, queryClient])
}
