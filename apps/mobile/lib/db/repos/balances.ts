import type { Driver } from '../driver'
import { notImplemented } from './not-implemented'
import type { BalancesRepo } from './types'

/** Placeholder until the balances repository lands; every method rejects. */
export function createBalancesRepo(_d: Driver): BalancesRepo {
  return notImplemented<BalancesRepo>('balances')
}
