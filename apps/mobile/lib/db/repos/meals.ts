import type { Driver } from '../driver'
import { notImplemented } from './not-implemented'
import type { MealsRepo } from './types'

/** Placeholder until the meals repository lands; every method rejects. */
export function createMealsRepo(_d: Driver): MealsRepo {
  return notImplemented<MealsRepo>('meals')
}
