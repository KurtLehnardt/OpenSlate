import type { Driver } from '../driver'
import { queryMemberBalance, queryStarBalances } from '../queries/balances'
import type { BalancesRepo } from './types'

/** Read-only; the SQL lives in lib/db/queries/balances.ts. */
export function createBalancesRepo(d: Driver): BalancesRepo {
  return {
    forHousehold: (householdId) => queryStarBalances(d, householdId),
    forMember: (memberId) => queryMemberBalance(d, memberId),
  }
}
