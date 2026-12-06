import { useCallback, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getRepos } from '../../lib/db/client'
import { useHousehold } from '../../contexts/HouseholdContext'

export interface Reward {
  id: string
  household_id: string
  title: string
  description: string | null
  star_cost: number
  image_url: string | null
  is_active: boolean
  created_at: string
}

export interface RewardRedemption {
  id: string
  /** null once the reward has been deleted (the redemption is kept). */
  reward_id: string | null
  member_id: string
  stars_spent: number
  status: 'pending' | 'approved' | 'rejected'
  approved_by: string | null
  created_at: string
}

interface StarBalance {
  earned: number
  spent: number
  balance: number
}

interface UseRewardsQueryResult {
  rewards: Reward[]
  redemptions: RewardRedemption[]
  starBalances: Record<string, StarBalance>
  loading: boolean
  refresh: () => Promise<void>
}

const EMPTY_REWARDS: Reward[] = []
const EMPTY_REDEMPTIONS: RewardRedemption[] = []
const EMPTY_BALANCES: Record<string, StarBalance> = {}

interface RewardsData {
  rewards: Reward[]
  redemptions: RewardRedemption[]
  starBalances: Record<string, StarBalance>
}

/**
 * Active rewards, every redemption and the star balance per member, read from
 * the local database through the repos. Balances are one SQL aggregate:
 *   SUM(task_completions.stars_earned) - SUM(stars_spent of pending + approved redemptions)
 *
 * Backed by TanStack Query; `useLocalInvalidation` refreshes the
 * `['rewards']` / `['reward-redemptions']` keys when the local tables change.
 */
export function useRewardsQuery(): UseRewardsQueryResult {
  const { household, members } = useHousehold()
  const householdId = household?.id
  const memberIds = useMemo(() => members.map((m) => m.id), [members])
  const memberIdsKey = memberIds.join(',')

  const query = useQuery({
    queryKey: ['rewards', householdId, memberIdsKey],
    queryFn: async (): Promise<RewardsData> => {
      if (!householdId) {
        return { rewards: [], redemptions: [], starBalances: {} }
      }

      const repos = await getRepos()
      const [rewards, redemptions, balances] = await Promise.all([
        repos.rewards.list(householdId, { activeOnly: true }),
        repos.redemptions.listForHousehold(householdId),
        repos.balances.forHousehold(householdId),
      ])

      // Balances are computed in SQL (earned minus pending + approved spend).
      const byMember = new Map(balances.map((b) => [b.memberId, b]))
      const starBalances: Record<string, StarBalance> = {}
      for (const id of memberIds) {
        const b = byMember.get(id)
        starBalances[id] = { earned: b?.earned ?? 0, spent: b?.spent ?? 0, balance: b?.balance ?? 0 }
      }

      return { rewards: rewards as Reward[], redemptions: redemptions as RewardRedemption[], starBalances }
    },
    enabled: !!householdId,
  })

  const { refetch } = query
  const refresh = useCallback(async () => {
    await refetch()
  }, [refetch])

  return {
    rewards: query.data?.rewards ?? EMPTY_REWARDS,
    redemptions: query.data?.redemptions ?? EMPTY_REDEMPTIONS,
    starBalances: query.data?.starBalances ?? EMPTY_BALANCES,
    loading: !!householdId && query.isPending,
    refresh,
  }
}
