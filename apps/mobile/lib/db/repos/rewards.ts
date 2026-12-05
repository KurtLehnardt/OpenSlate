import type { Driver } from '../driver'
import { notImplemented } from './not-implemented'
import type { RewardsRepo } from './types'

/**
 * Placeholder until the rewards repository lands; every method rejects.
 *
 * Contract the implementation must honour (see RewardsRepo in types.ts):
 * remove(id) runs in ONE d.tx(): first reject (status = 'rejected') every
 * PENDING redemption of the reward, releasing the stars it held, then delete
 * the reward (its approved/rejected redemptions stay, reward_id -> NULL).
 */
export function createRewardsRepo(_d: Driver): RewardsRepo {
  return notImplemented<RewardsRepo>('rewards')
}
