/**
 * What writes new recipes on this device (docs/specs/recipe-ideas.md 5.7): Apple's model, the provider with the family's
 * own key, whichever is there, or nothing. Off until a parent chooses. For Apple's model that is all the consent it needs
 * (9.2); a provider needs its own consent and a key as well, which lib/ai/guard.ts asks for at every request. Whatever
 * else is stored counts as off, and so does everything in a build without AI, such as the store version (lib/ai/build.ts).
 */
import { aiInThisBuild } from '../ai/build'
import type { Driver } from '../db/driver'
import { KV_KEYS, kvGet, kvSet } from '../db/kv'
import type { RecipeSource } from './capabilities'

export type { RecipeSource }

const CHOICES: readonly string[] = ['auto', 'apple', 'provider'] satisfies RecipeSource[]

export async function loadRecipeSource(d: Driver): Promise<RecipeSource> {
  if (!aiInThisBuild()) return 'off'
  const stored = await kvGet(d, KV_KEYS.aiSource)
  return stored !== null && CHOICES.includes(stored) ? (stored as RecipeSource) : 'off'
}

export async function saveRecipeSource(d: Driver, source: RecipeSource): Promise<void> {
  await kvSet(d, KV_KEYS.aiSource, source)
}

/**
 * Takes the provider out of the choice, because its key goes or there was none: a key alone lets nobody write a recipe,
 * so with a new one a parent chooses again. "Automatic" becomes Apple's model, which it was as well.
 */
export async function forgetProviderChoice(d: Driver): Promise<void> {
  await d.tx(async (t) => {
    const stored = await kvGet(t, KV_KEYS.aiSource)
    if (stored === 'provider') await saveRecipeSource(t, 'off')
    if (stored === 'auto') await saveRecipeSource(t, 'apple')
  })
}
