import { useEffect, useRef } from 'react'
import { getDb } from '../lib/db/client'
import { logError } from '../lib/logger'
import { sweepOrphanFiles } from '../lib/backup/orphan-files'

/**
 * Once per launch, after the shell is ready: delete reward pictures no reward
 * names and photos no media row names (left by a crash between copying a
 * file and saving its row).
 * Runs in the background; a failure is logged and ignored.
 */
export function useRewardImageSweep(ready: boolean): void {
  const done = useRef(false)
  useEffect(() => {
    if (!ready || done.current) return
    done.current = true
    void (async () => {
      try {
        await sweepOrphanFiles(await getDb())
      } catch (err) {
        logError('rewards', err, { step: 'orphan-picture-sweep' })
      }
    })()
  }, [ready])
}
