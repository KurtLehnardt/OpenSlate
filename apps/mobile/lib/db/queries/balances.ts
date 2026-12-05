/**
 * Star balances, aggregated in SQL (one query for the whole household, no
 * per-member round trips).
 *
 *   earned  = SUM(task_completions.stars_earned)
 *   spent   = SUM(reward_redemptions.stars_spent) for status pending or approved
 *   balance = earned - spent
 *
 * `pending` counts as spent: a request reserves its stars (see SPENT_STATUSES
 * in hooks/queries/useTasksQuery.ts for why). Rejected redemptions do not
 * count. `stars_spent` is the cost snapshot taken at redemption time, so
 * later changes to rewards.star_cost and deleting the reward (its
 * redemptions are kept with reward_id = NULL) do not change a balance.
 */
import type { Driver } from '../driver'
import type { StarBalance } from '../repos/types'

/** Redemption statuses whose stars count as spent. */
export const SPENT_STATUSES = ['pending', 'approved'] as const

const SELECT_BALANCES = `
SELECT m.id AS memberId,
       coalesce(e.earned, 0) AS earned,
       coalesce(s.spent, 0) AS spent,
       coalesce(e.earned, 0) - coalesce(s.spent, 0) AS balance
  FROM members m
  LEFT JOIN (SELECT member_id, sum(stars_earned) AS earned
               FROM task_completions GROUP BY member_id) e ON e.member_id = m.id
  LEFT JOIN (SELECT member_id, sum(stars_spent) AS spent
               FROM reward_redemptions
              WHERE status IN (${SPENT_STATUSES.map((s) => `'${s}'`).join(', ')})
              GROUP BY member_id) s ON s.member_id = m.id`

/**
 * Balances of the household's non-deleted members, ordered like the member
 * list (sort_order, then id). Members with no activity get zeros.
 */
export function queryStarBalances(d: Driver, householdId: string): Promise<StarBalance[]> {
  return d.all<StarBalance>(
    `${SELECT_BALANCES}
      WHERE m.household_id = ? AND m.deleted_at IS NULL
      ORDER BY m.sort_order, m.id`,
    [householdId]
  )
}

/**
 * One member's balance (soft-deleted members included, so history stays
 * readable). An unknown id yields zeros.
 */
export async function queryMemberBalance(d: Driver, memberId: string): Promise<StarBalance> {
  const row = await d.get<StarBalance>(`${SELECT_BALANCES} WHERE m.id = ?`, [memberId])
  return row ?? { memberId, earned: 0, spent: 0, balance: 0 }
}
