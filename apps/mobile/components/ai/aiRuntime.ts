/**
 * The real platform pieces of AI with the family's own key: expo's fetch, the Keychain, the settings in the
 * database and the change bus. The rules are in lib/ai and take these as inputs, so they are tested on Node.
 *
 * This is the only file that creates a guard and gives it a fetch. The fetch and the reader of the whole key
 * may be used only inside that one call (lib/no-cloud-code.test.ts), so every request goes through the guard.
 */
import { fetch as expoFetch } from 'expo/fetch'
import { fail } from '../../lib/ai/errors'
import { createAiGuard } from '../../lib/ai/guard'
import { createAiKeyReader, createAiKeyStore } from '../../lib/ai/keys'
import { addAiUsage, readAiGate } from '../../lib/ai/settings'
import type { AiFetch, ProviderId, Result } from '../../lib/ai/types'
import { ALL_TABLES, subscribe } from '../../lib/db/bus'
import { getDb } from '../../lib/db/client'
import { KV_TABLE } from '../../lib/db/kv'
import { logError } from '../../lib/logger'
import { forgetProviderChoice } from '../../lib/recipe-ideas/source'

/** Gives the last four characters of the key at most. Save it with `saveAiKey` and remove it with `removeAiKey`. */
export const aiKeys = createAiKeyStore()

const readGate = async () => readAiGate(await getDb())

/**
 * The one way to an AI provider. Ask for the PIN first, for every request (hooks/useAiParent.ts, `request`):
 * the guard cannot know who is in front of the device.
 */
export const aiGuard = createAiGuard({
  fetchImpl: (url, init) => expoFetch(url, init) as unknown as ReturnType<AiFetch>,
  keys: createAiKeyReader(),
  readGate,
  // Withdraw consent, the Labs switch, a restore and Erase all data all announce a change of kv.
  watchGate: (changed) => subscribe((table) => void ((table === KV_TABLE || table === ALL_TABLES) && changed())),
  onUsed: async (usage) => {
    try {
      await addAiUsage(await getDb(), usage, new Date())
    } catch (err) {
      logError('ai-usage', err)
    }
  },
})

/**
 * "Save key". Where there was no key, a choice of this provider for new recipes is an old one: the key was removed, or it
 * did not come along to a new phone. It is taken back before the key is there, so the new key alone sends nothing.
 */
export async function saveAiKey(provider: ProviderId, pasted: string): Promise<Result<string>> {
  const before = await aiKeys.lastFour(provider)
  if (!before.ok) return before
  if (before.value === null) {
    try {
      await forgetProviderChoice(await getDb())
    } catch (err) {
      logError('ai-keys', err, { op: 'forget-choice' })
      return fail('storage_not_ready')
    }
  }
  return aiKeys.save(provider, pasted)
}

/**
 * "Remove key". The Keychain does not tell the guard of a change, so a running request is stopped here. It is
 * stopped again after the key is gone, because a request can start in between with the key it has just read. The choice
 * of this provider for new recipes goes with the key.
 */
export async function removeAiKey(provider: ProviderId): Promise<Result<null>> {
  aiGuard.stop()
  const removed = await aiKeys.remove(provider)
  aiGuard.stop()
  if (removed.ok) {
    try {
      await forgetProviderChoice(await getDb())
    } catch (err) {
      // The key is gone, and that is what was asked for. `saveAiKey` takes the choice back as well.
      logError('ai-keys', err, { op: 'forget-choice' })
    }
  }
  return removed
}
