import type { Driver } from '../driver'
import { notImplemented } from './not-implemented'
import type { RewardsRepo } from './types'

/** Placeholder until the rewards repository lands; every method rejects. */
export function createRewardsRepo(_d: Driver): RewardsRepo {
  return notImplemented<RewardsRepo>('rewards')
}
