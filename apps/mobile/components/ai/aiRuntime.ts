/**
 * The real platform pieces of AI with the family's own key: expo's fetch, the Keychain, the settings in the
 * database and the change bus. The rules are in lib/ai and take these as inputs, so they are tested on Node.
 *
 * This is the only file that creates a guard and gives it a fetch. The fetch and the reader of the whole key
 * may be used only inside that one call (lib/no-cloud-code.test.ts), so every request goes through the guard.
 */
import { fetch as expoFetch } from 'expo/fetch'
import type { OwnAddress } from '../../lib/ai/address'
import { fail } from '../../lib/ai/errors'
import { createAiGuard } from '../../lib/ai/guard'
import { aiKeyMark, createAiKeyReader, createAiKeyStore, providersWithKey } from '../../lib/ai/keys'
import { addAiUsage, readAiAddress, readAiGate, readAiProvider, setAiAddress, setAiProvider, simplifyAnswerForm } from '../../lib/ai/settings'
import { needsKey } from '../../lib/ai/setup'
import { type AiFetch, type ProviderId, type Receiver, type Result } from '../../lib/ai/types'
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
  onFormRefused: async (to, model) => {
    try {
      await simplifyAnswerForm(await getDb(), to, model)
    } catch (err) {
      logError('ai-settings', err, { op: 'answer-form' })
    }
  },
})

/**
 * "Save key". Where there was no key, a choice of this provider for new recipes is an old one: the key was removed, or it
 * did not come along to a new phone. It is taken back before the key is there, so the new key alone sends nothing.
 * An own address works without a key as well, so there the choice says nothing about an old key.
 */
export async function saveAiKey(to: Receiver, pasted: string): Promise<Result<string>> {
  const before = await aiKeys.lastFour(to)
  if (!before.ok) return before
  if (before.value === null && needsKey(to)) {
    try {
      await forgetProviderChoice(await getDb())
    } catch (err) {
      logError('ai-keys', err, { op: 'forget-choice' })
      return fail('storage_not_ready')
    }
  }
  return aiKeys.save(to, pasted)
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

/**
 * The saved keys of every provider with their last characters, for the places that remove them. A new phone that was set
 * up from a backup of another one has the note of a key, but not the key: such a note is removed.
 */
export async function savedAiKeys(): Promise<Result<Array<{ provider: ProviderId; end: string }>>> {
  const d = await getDb()
  const found: Array<{ provider: ProviderId; end: string }> = []
  for (const provider of await providersWithKey(d)) {
    const key = await aiKeys.lastFour(provider)
    if (!key.ok) return key
    if (key.value !== null) found.push({ provider, end: key.value })
    else await aiKeyMark(async () => d).clear(provider)
  }
  return { ok: true, value: found, usage: null }
}

/** Removes these keys, each of them also when another one stays. */
export async function removeAiKeys(providers: readonly ProviderId[]): Promise<Result<null>> {
  let result: Result<null> = { ok: true, value: null, usage: null }
  for (const provider of providers) {
    const removed = await removeAiKey(provider)
    if (!removed.ok) result = removed
  }
  return result
}

/**
 * Another provider. What is running is stopped, because the consent goes, and the choice of a provider for new recipes
 * is taken back: a parent chose the other one. The keys stay, each for its own provider.
 */
export async function changeAiProvider(provider: ProviderId): Promise<void> {
  const d = await getDb()
  if ((await readAiProvider(d)) === provider) return
  await forgetProviderChoice(d)
  await setAiProvider(d, provider)
}

/**
 * "Save address", and with null "Remove address". For another scheme, host or port the key goes first, and when it cannot
 * be removed, the old address stays: a key is never next to an address that it was not saved for. The reader of the key
 * compares the two as well (lib/ai/keys.ts).
 */
export async function saveAiAddress(address: OwnAddress | null): Promise<Result<null>> {
  const d = await getDb()
  const before = await readAiAddress(d)
  if (address === null || before?.origin !== address.origin) {
    const removed = await removeAiKey('compatible')
    if (!removed.ok) return removed
  }
  await setAiAddress(d, address)
  return { ok: true, value: null, usage: null }
}
