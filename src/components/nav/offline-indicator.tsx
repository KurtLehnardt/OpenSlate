'use client'

import { useCallback, useEffect, useState } from 'react'
import { WifiOffIcon, RefreshCwIcon, AlertTriangleIcon, XIcon } from 'lucide-react'
import { useOnlineStatus } from '@/lib/hooks/use-online-status'
import { replayQueue, getConflicts, clearConflicts, type Conflict } from '@/lib/offline-queue'

export function OfflineIndicator() {
  const { isOnline, queueLength, refreshQueueLength } = useOnlineStatus()
  const [syncing, setSyncing] = useState(false)
  const [conflicts, setConflicts] = useState<Conflict[]>([])
  const [showConflicts, setShowConflicts] = useState(false)

  const replay = useCallback(async () => {
    if (syncing) return
    setSyncing(true)

    try {
      const result = await replayQueue(async (actionPath, payload) => {
        // Call the server action via fetch
        const res = await fetch(actionPath, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        if (!res.ok) {
          return { error: `Server returned ${res.status}` }
        }
        const data = await res.json().catch(() => ({}))
        return data.error ? { error: data.error } : {}
      })

      await refreshQueueLength()

      if (result.conflicts > 0) {
        const c = await getConflicts()
        setConflicts(c)
        setShowConflicts(true)
      }
    } catch {
      // replay failed entirely
    } finally {
      setSyncing(false)
    }
  }, [syncing, refreshQueueLength])

  // Auto-replay when coming back online
  useEffect(() => {
    if (isOnline && queueLength > 0 && !syncing) {
      replay()
    }
  }, [isOnline, queueLength, syncing, replay])

  const dismissConflicts = useCallback(async () => {
    await clearConflicts()
    setConflicts([])
    setShowConflicts(false)
  }, [])

  // Nothing to show when online with no queue and no conflicts
  if (isOnline && queueLength === 0 && !syncing && !showConflicts) {
    return null
  }

  return (
    <div className="flex flex-col">
      {/* Offline banner */}
      {!isOnline && (
        <div className="flex items-center gap-2 rounded-md bg-yellow-100 px-3 py-1.5 text-xs text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-200">
          <WifiOffIcon className="h-3.5 w-3.5 shrink-0" />
          <span>
            You&apos;re offline
            {queueLength > 0 && ` \u2014 ${queueLength} pending change${queueLength !== 1 ? 's' : ''}`}
          </span>
        </div>
      )}

      {/* Syncing state */}
      {syncing && (
        <div className="flex items-center gap-2 rounded-md bg-blue-100 px-3 py-1.5 text-xs text-blue-800 dark:bg-blue-900/30 dark:text-blue-200">
          <RefreshCwIcon className="h-3.5 w-3.5 shrink-0 animate-spin" />
          <span>Syncing changes...</span>
        </div>
      )}

      {/* Conflict notification */}
      {showConflicts && conflicts.length > 0 && (
        <div className="flex items-center gap-2 rounded-md bg-red-100 px-3 py-1.5 text-xs text-red-800 dark:bg-red-900/30 dark:text-red-200">
          <AlertTriangleIcon className="h-3.5 w-3.5 shrink-0" />
          <span>
            {conflicts.length} change{conflicts.length !== 1 ? 's' : ''} could not be synced (server version kept)
          </span>
          <button
            type="button"
            onClick={dismissConflicts}
            className="ml-auto rounded p-0.5 hover:bg-red-200 dark:hover:bg-red-800"
            aria-label="Dismiss conflicts"
          >
            <XIcon className="h-3 w-3" />
          </button>
        </div>
      )}
    </div>
  )
}
