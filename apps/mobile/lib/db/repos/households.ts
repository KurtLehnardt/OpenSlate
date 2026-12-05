import type { Driver } from '../driver'
import { notImplemented } from './not-implemented'
import type { HouseholdsRepo } from './types'

/** Placeholder until the households repository lands; every method rejects. */
export function createHouseholdsRepo(_d: Driver): HouseholdsRepo {
  return notImplemented<HouseholdsRepo>('households')
}
