/**
 * The real platform pieces of AI with the family's own key: expo's fetch, the Keychain, the settings in the
 * database and the change bus. The rules are in lib/ai and take these as inputs, so they are tested on Node.
 *
 * This is the only file that creates a guard and gives it a fetch. The fetch and the reader of the whole key
 * may be used only inside that one call (lib/no-cloud-code.test.ts), so every request goes through the guard.
 */
import { fetch as expoFetch } from 'expo/fetch'
import { createAiGuard } from '../../lib/ai/guard'
import { createAiKeyReader, createAiKeyStore } from '../../lib/ai/keys'
import { addAiUsage, readAiGate } from '../../lib/ai/settings'
import type { AiFetch, ProviderId, Result } from '../../lib/ai/types'
import { ALL_TABLES, subscribe } from '../../lib/db/bus'
import { getDb } from '../../lib/db/client'
import { KV_TABLE } from '../../lib/db/kv'
import { logError } from '../../lib/logger'

/** For the settings screen: saves and removes the key, and gives its last four characters at most. */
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
 * "Remove key". The Keychain does not tell the guard of a change, so a running request is stopped here. It is
 * stopped again after the key is gone, because a request can start in between with the key it has just read.
 */
export async function removeAiKey(provider: ProviderId): Promise<Result<null>> {
  aiGuard.stop()
  const removed = await aiKeys.remove(provider)
  aiGuard.stop()
  return removed
}
