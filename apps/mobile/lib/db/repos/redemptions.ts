import type { Driver } from '../driver'
import { notImplemented } from './not-implemented'
import type { RedemptionsRepo } from './types'

/** Placeholder until the redemptions repository lands; every method rejects. */
export function createRedemptionsRepo(_d: Driver): RedemptionsRepo {
  return notImplemented<RedemptionsRepo>('redemptions')
}
