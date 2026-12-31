/**
 * The Home Screen widgets after a write by voice while the app is not on the screen (docs/specs/widgets.md, section 4.1):
 * their file is written at once, and once more after the sync that follows, with what the other devices had changed.
 *
 * In a build without widgets this is the sync alone, as before.
 */
import { logWarn } from '../../lib/logger'
import { inBackgroundTime } from '../../lib/widgets/background-time'
import { errorName, widgetWriter } from '../../lib/widgets/run'
import type { CommandsModule } from '../../modules/openslate-commands'
import { syncVoiceWrite } from './voiceSync'

/**
 * `away` says whether the app is still off the screen: once it is back, hooks/useWidgetSnapshot.ts writes, and not at that
 * moment. Never rejects.
 */
export async function afterVoiceWrite(native: Pick<CommandsModule, 'beginWork' | 'endWork'>, away: () => boolean): Promise<void> {
  const writer = widgetWriter()
  if (!writer) return void (await syncVoiceWrite(native))
  // Beside the sync and not before it: neither may take time from the other.
  const synced = syncVoiceWrite(native)
  try {
    await inBackgroundTime(native, async () => {
      const [ran] = await Promise.all([synced, writer.run({ offScreen: true })])
      if (ran && away()) await writer.run({ offScreen: true })
    })
  } catch (err) {
    // The next opening of the app writes the file.
    logWarn('widgets', 'not written after a command', { error: errorName(err) })
  }
}
