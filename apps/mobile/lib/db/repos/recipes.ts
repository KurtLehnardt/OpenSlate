import type { Driver } from '../driver'
import { notImplemented } from './not-implemented'
import type { RecipesRepo } from './types'

/** Placeholder until the recipes repository lands; every method rejects. */
export function createRecipesRepo(_d: Driver): RecipesRepo {
  return notImplemented<RecipesRepo>('recipes')
}
