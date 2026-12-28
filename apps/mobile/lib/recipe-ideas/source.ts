/**
 * What writes new recipes on this device (docs/specs/recipe-ideas.md 5.7): Apple's model, or nothing. Off until a
 * parent turns it on, which is all the consent that a model on the device needs (9.2). Whatever else is stored counts as off.
 */
import type { Driver } from '../db/driver'
import { KV_KEYS, kvGet, kvSet } from '../db/kv'

export type RecipeSource = 'off' | 'apple'

export const loadRecipeSource = async (d: Driver): Promise<RecipeSource> => ((await kvGet(d, KV_KEYS.aiSource)) === 'apple' ? 'apple' : 'off')

export async function saveRecipeSource(d: Driver, source: RecipeSource): Promise<void> {
  await kvSet(d, KV_KEYS.aiSource, source)
}
