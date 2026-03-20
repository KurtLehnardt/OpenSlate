import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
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

/**
 * Fetch rewards for the current household.
 * Calculates star balance per member:
 *   SUM(task_completions.stars_earned) - SUM(reward_redemptions.stars_spent)
 */
export function useRewardsQuery(): UseRewardsQueryResult {
  const { household, members } = useHousehold()
  const [rewards, setRewards] = useState<Reward[]>([])
  const [redemptions, setRedemptions] = useState<RewardRedemption[]>([])
  const [starBalances, setStarBalances] = useState<Record<string, StarBalance>>({})
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    if (!household) {
      setLoading(false)
      return
    }

    const memberIds = members.map((m) => m.id)

    // Parallel fetch: rewards, redemptions, completions
    const [rewardsRes, redemptionsRes, completionsRes] = await Promise.all([
      supabase
        .from('rewards')
        .select('*')
        .eq('household_id', household.id)
        .eq('is_active', true)
        .order('star_cost', { ascending: true }),

      memberIds.length > 0
        ? supabase
            .from('reward_redemptions')
            .select('*')
            .in('member_id', memberIds)
            .order('created_at', { ascending: false })
        : Promise.resolve({ data: [], error: null }),

      memberIds.length > 0
        ? supabase
            .from('task_completions')
            .select('member_id, stars_earned')
            .in('member_id', memberIds)
        : Promise.resolve({ data: [], error: null }),
    ])

    setRewards(rewardsRes.data ?? [])
    setRedemptions((redemptionsRes.data ?? []) as RewardRedemption[])

    // Calculate star balances per member
    const completions = completionsRes.data ?? []
    const allRedemptions = (redemptionsRes.data ?? []) as RewardRedemption[]
    const balances: Record<string, StarBalance> = {}

    for (const id of memberIds) {
      const earned = completions
        .filter((c: { member_id: string }) => c.member_id === id)
        .reduce((sum: number, c: { stars_earned: number }) => sum + c.stars_earned, 0)

      // Only count pending + approved redemptions as spent
      const spent = allRedemptions
        .filter((r) => r.member_id === id && (r.status === 'pending' || r.status === 'approved'))
        .reduce((sum, r) => sum + r.stars_spent, 0)

      balances[id] = { earned, spent, balance: earned - spent }
    }

    setStarBalances(balances)
    setLoading(false)
  }, [household, members])

  useEffect(() => {
    refresh()
  }, [refresh])

  return { rewards, redemptions, starBalances, loading, refresh }
}
