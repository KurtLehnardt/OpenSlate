/** The time that iOS gives an app which is not on the screen, for the file of the widgets. */
import type { CommandsModule } from '../../modules/openslate-commands'
import { within } from '../commands/within'

type BackgroundTime = Pick<CommandsModule, 'beginWork' | 'endWork'>

/** iOS gives about 30 seconds in all. When it ends the time earlier, the native side gives it back. */
export const BACKGROUND_LIMIT_MS = 28_000

/**
 * Does `work` within a background task of iOS. Without the native module it is done without one. When iOS gives no time it
 * is not begun: it would be suspended in the middle, and the next return to the screen writes the file anyway. Rejects when
 * the work has not been done, or not in time.
 */
export async function inBackgroundTime(native: BackgroundTime | null, work: () => Promise<unknown>): Promise<void> {
  const id = native?.beginWork()
  if (id === 0) throw new Error('No time in the background')
  try {
    await within(BACKGROUND_LIMIT_MS, work())
  } finally {
    try {
      if (id !== undefined) native?.endWork(id)
    } catch {
      // The native side is gone (a reload in development).
    }
  }
}
