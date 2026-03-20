import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { redirect } from 'next/navigation'
import { RewardsView } from '@/components/rewards/rewards-view'

export default async function RewardsPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const admin = createAdminClient()

  const { data: member } = await admin
    .from('members')
    .select('*')
    .eq('user_id', user.id)
    .limit(1)
    .single()

  if (!member) redirect('/household/create')

  const householdId = member.household_id

  // Fetch active rewards
  const { data: rewards } = await admin
    .from('rewards')
    .select('*')
    .eq('household_id', householdId)
    .eq('is_active', true)
    .order('star_cost', { ascending: true })

  // Fetch all members
  const { data: members } = await admin
    .from('members')
    .select('id, name, color, role')
    .eq('household_id', householdId)

  const memberIds = (members ?? []).map((m) => m.id)

  // Compute balances: earned - spent
  const { data: completions } = await admin
    .from('task_completions')
    .select('member_id, stars_earned')
    .in('member_id', memberIds)

  const rewardIds = (rewards ?? []).map((r) => r.id)

  let redemptionsAll: { member_id: string; stars_spent: number; status: string }[] = []
  if (rewardIds.length > 0) {
    const { data } = await admin
      .from('reward_redemptions')
      .select('member_id, stars_spent, status')
      .in('member_id', memberIds)
    redemptionsAll = data ?? []
  } else {
    const { data } = await admin
      .from('reward_redemptions')
      .select('member_id, stars_spent, status')
      .in('member_id', memberIds)
    redemptionsAll = data ?? []
  }

  const balances: Record<string, number> = {}
  for (const id of memberIds) {
    const earned = (completions ?? [])
      .filter((c) => c.member_id === id)
      .reduce((sum, c) => sum + c.stars_earned, 0)
    const spent = redemptionsAll
      .filter((r) => r.member_id === id && r.status === 'approved')
      .reduce((sum, r) => sum + r.stars_spent, 0)
    balances[id] = earned - spent
  }

  // Fetch pending redemptions with member + reward info
  let pendingRedemptions: Array<{
    id: string
    reward_id: string
    member_id: string
    stars_spent: number
    status: string
    approved_by: string | null
    created_at: string
    updated_at: string
    member: { id: string; name: string; color: string } | null
    reward: { id: string; title: string; star_cost: number } | null
  }> = []

  if (rewardIds.length > 0) {
    const { data: pending } = await admin
      .from('reward_redemptions')
      .select('*')
      .in('reward_id', rewardIds)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })

    const memberMap = new Map((members ?? []).map((m) => [m.id, m]))
    const rewardMap = new Map((rewards ?? []).map((r) => [r.id, { id: r.id, title: r.title, star_cost: r.star_cost }]))

    pendingRedemptions = (pending ?? []).map((r) => ({
      ...r,
      member: memberMap.get(r.member_id) ?? null,
      reward: rewardMap.get(r.reward_id) ?? null,
    }))
  }

  return (
    <RewardsView
      initialRewards={rewards ?? []}
      initialBalances={balances}
      initialPendingRedemptions={pendingRedemptions}
    />
  )
}
