/**
 * Household sync after a write by voice while the app is not on the screen (docs/specs/smart-home.md 5.5): one run of the
 * same runtime that the screen uses, within a background task of iOS. Nothing else of the app syncs in the background.
 *
 * With sync off on this device nothing is loaded: neither the sync runtime nor the CloudKit module.
 */
import { within } from '../../lib/commands/within'
import { getDb } from '../../lib/db/client'
import { KV_KEYS, kvGet } from '../../lib/db/kv'
import { logError } from '../../lib/logger'
import type { CommandsModule } from '../../modules/openslate-commands'

/**
 * How long a run is waited for. iOS gives an app about 30 seconds after it has left the screen, and the reminders may
 * have used 5 of them. When iOS ends the time earlier, the native side gives it back (OpenSlateCommandsModule.swift).
 */
export const VOICE_SYNC_LIMIT_MS = 20_000

async function run(): Promise<boolean> {
  if ((await kvGet(await getDb(), KV_KEYS.syncEnabled)) !== '1') return false
  await (await import('../sync/syncRuntime')).syncAfterVoiceWrite()
  return true
}

/**
 * Never rejects. Called again during a run, it joins that run, and the scheduler adds one more afterwards. A run that is
 * not over in time is only not waited for: iOS suspends the app, and the run goes on or fails when the app runs again.
 * Resolves whether a run was made and has ended.
 */
export async function syncVoiceWrite(native: Pick<CommandsModule, 'beginWork' | 'endWork'>): Promise<boolean> {
  let work = 0
  try {
    work = native.beginWork()
    // 0: iOS gives no time. The next normal run sends the change.
    return work !== 0 && (await within(VOICE_SYNC_LIMIT_MS, run()))
  } catch (err) {
    logError('sync', err, { op: 'voice' })
    return false
  } finally {
    try {
      if (work !== 0) native.endWork(work)
    } catch {
      // The native side is gone (a reload in development).
    }
  }
}
