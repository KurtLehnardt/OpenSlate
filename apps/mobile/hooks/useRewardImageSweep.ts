import { useEffect, useRef } from 'react'
import { getDb } from '../lib/db/client'
import { logError } from '../lib/logger'
import { sweepOrphanFiles } from '../lib/backup/orphan-files'
import { sweepPickerCache } from '../lib/media-files'

/**
 * Once per launch, after the shell is ready: delete reward pictures no reward
 * names, move photos no media row names to the photos trash (left by a crash
 * between copying a file and saving its row), purge trash older than 30 days,
 * finish an Erase all data whose files could not be deleted
 * (lib/backup/orphan-files.ts), and clear the photo picker's leftover copies
 * in Caches/ImagePicker.
 * Runs in the background; a failure is logged and ignored.
 */
export function useRewardImageSweep(ready: boolean): void {
  const done = useRef(false)
  useEffect(() => {
    if (!ready || done.current) return
    done.current = true
    void (async () => {
      try {
        await sweepOrphanFiles(await getDb(), {
          mode: 'launch',
          log: (err, context) => logError('files', err, context),
        })
      } catch (err) {
        logError('rewards', err, { step: 'orphan-picture-sweep' })
      }
      // Copies the photo picker left behind when an import was interrupted.
      sweepPickerCache()
    })()
  }, [ready])
}
