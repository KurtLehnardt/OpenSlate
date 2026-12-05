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
 * Likewise `stars_earned` snapshots tasks.star_value at completion time and
 * a deleted task leaves its completions behind with task_id = NULL; they are
 * counted by member_id, so deleting a task never takes earned stars away.
 */
import type { Driver } from '../driver'
import type { StarBalance } from '../repos/types'

/** Redemption statuses whose stars count as spent. */
export const SPENT_STATUSES = ['pending', 'approved'] as const

const SPENT_IN = `(${SPENT_STATUSES.map((s) => `'${s}'`).join(', ')})`

// Household-wide: one pass over each child table, grouped by member.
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
              WHERE status IN ${SPENT_IN}
              GROUP BY member_id) s ON s.member_id = m.id`

// One member: correlated subqueries that read only that member's rows
// through the task_completions_member / reward_redemptions_member indexes,
// instead of aggregating every member's history and keeping one row.
const SELECT_MEMBER_BALANCE = `
SELECT ? AS memberId, earned, spent, earned - spent AS balance
  FROM (SELECT (SELECT coalesce(sum(stars_earned), 0) FROM task_completions WHERE member_id = ?) AS earned,
               (SELECT coalesce(sum(stars_spent), 0) FROM reward_redemptions
                 WHERE member_id = ? AND status IN ${SPENT_IN}) AS spent)`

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
 * readable). An unknown id yields zeros. One query, index-only per member.
 */
export async function queryMemberBalance(d: Driver, memberId: string): Promise<StarBalance> {
  const row = await d.get<StarBalance>(SELECT_MEMBER_BALANCE, [memberId, memberId, memberId])
  return row ?? { memberId, earned: 0, spent: 0, balance: 0 }
}
