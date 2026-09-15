import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  discardFailedMutations,
  flushOfflineQueue,
  getFailedMutations,
  getQueueStatus,
  refreshQueueStatus,
  retryFailedMutations,
  subscribeToQueueStatus,
  type FailedMutation,
  type QueueStatus,
} from '../lib/offline-queue'

export type { FailedMutation, QueueStatus }

export interface OfflineQueueState extends QueueStatus {
  /** True when there is anything the user should know about. */
  hasUnsyncedChanges: boolean
  /** Retry everything that previously failed. */
  retryFailed: () => Promise<void>
  /** Permanently discard failed writes. */
  discardFailed: () => Promise<void>
  /** Attempt a flush now (e.g. pull-to-refresh). */
  syncNow: () => Promise<void>
  /** Details of the failed writes, for a "couldn't save" screen. */
  listFailed: () => Promise<FailedMutation[]>
}

/**
 * Surfaces offline-queue state so the UI can show a "N changes not synced" /
 * "couldn't save" affordance. Previously the counts existed but were never
 * read anywhere, so failed writes disappeared silently.
 */
export function useOfflineQueue(): OfflineQueueState {
  const queryClient = useQueryClient()
  const status = useSyncExternalStore(subscribeToQueueStatus, getQueueStatus, getQueueStatus)

  useEffect(() => {
    void refreshQueueStatus()
  }, [])

  const retryFailed = useCallback(async () => {
    const { synced } = await retryFailedMutations()
    if (synced > 0) queryClient.invalidateQueries()
  }, [queryClient])

  const discardFailed = useCallback(async () => {
    await discardFailedMutations()
  }, [])

  const syncNow = useCallback(async () => {
    const { synced } = await flushOfflineQueue()
    if (synced > 0) queryClient.invalidateQueries()
  }, [queryClient])

  const listFailed = useCallback(() => getFailedMutations(), [])

  return {
    ...status,
    hasUnsyncedChanges: status.pending > 0 || status.failed > 0,
    retryFailed,
    discardFailed,
    syncNow,
    listFailed,
  }
}
