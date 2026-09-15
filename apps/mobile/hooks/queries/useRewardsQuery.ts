import { useCallback, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { db } from '../../lib/supabase'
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
  reward_id: string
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
 * Fetch rewards for the current household.
 * Calculates star balance per member:
 *   SUM(task_completions.stars_earned) - SUM(reward_redemptions.stars_spent)
 *
 * Backed by TanStack Query so that `useRealtime`'s `['rewards']` /
 * `['reward-redemptions']` invalidations actually refresh it — the previous
 * useState/useEffect implementation was invisible to the query cache, so
 * realtime reward changes never showed up.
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

      const [rewardsRes, redemptionsRes, completionsRes] = await Promise.all([
        db
          .from('rewards')
          .select('*')
          .eq('household_id', householdId)
          .eq('is_active', true)
          .order('star_cost', { ascending: true }),

        memberIds.length > 0
          ? db
              .from('reward_redemptions')
              .select('*')
              .in('member_id', memberIds)
              .order('created_at', { ascending: false })
          : Promise.resolve({ data: [], error: null }),

        memberIds.length > 0
          ? db.from('task_completions').select('member_id, stars_earned').in('member_id', memberIds)
          : Promise.resolve({ data: [], error: null }),
      ])

      if (rewardsRes.error) throw rewardsRes.error
      if (redemptionsRes.error) throw redemptionsRes.error
      if (completionsRes.error) throw completionsRes.error

      const rewards = (rewardsRes.data ?? []) as unknown as Reward[]
      const redemptions = (redemptionsRes.data ?? []) as unknown as RewardRedemption[]
      const completions = (completionsRes.data ?? []) as { member_id: string; stars_earned: number }[]

      const starBalances: Record<string, StarBalance> = {}
      for (const id of memberIds) {
        const earned = completions
          .filter((c) => c.member_id === id)
          .reduce((sum, c) => sum + c.stars_earned, 0)

        // Only count pending + approved redemptions as spent
        const spent = redemptions
          .filter((r) => r.member_id === id && (r.status === 'pending' || r.status === 'approved'))
          .reduce((sum, r) => sum + r.stars_spent, 0)

        starBalances[id] = { earned, spent, balance: earned - spent }
      }

      return { rewards, redemptions, starBalances }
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
