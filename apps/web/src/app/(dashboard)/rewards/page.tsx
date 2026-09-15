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

  // Rewards and members are independent — fetch them together rather than
  // serially. (These two used to head a chain of five sequential round trips.)
  const [{ data: rewards }, { data: members }] = await Promise.all([
    admin
      .from('rewards')
      .select('*')
      .eq('household_id', householdId)
      .eq('is_active', true)
      .order('star_cost', { ascending: true }),
    admin
      .from('members')
      .select('id, name, color, role')
      .eq('household_id', householdId),
  ] as const)

  const memberIds = (members ?? []).map((m) => m.id)
  const rewardIds = (rewards ?? []).map((r) => r.id)

  /** One aggregated row per member. */
  type StarSumRow = { member_id: string; stars: number | null }

  // A never-matching sentinel keeps every branch the same query shape, so an
  // empty household does not need a separate code path.
  const NO_MATCH = '00000000-0000-0000-0000-000000000000'
  const memberFilter = memberIds.length ? memberIds : [NO_MATCH]
  const rewardFilter = rewardIds.length ? rewardIds : [NO_MATCH]

  // Balances are earned minus spent. This previously pulled every
  // task_completion and every reward_redemption row in the household's entire
  // history — roughly 14,600 rows to produce four integers — and summed them
  // in JS. Both branches of the old `if (rewardIds.length > 0)` ran the
  // identical query, so that condition did nothing either.
  //
  // The sums are computed in SQL now (PostgREST aggregate + implicit group by
  // member_id), so only one row per member crosses the wire. All three queries
  // are independent and run concurrently.
  const [earned, spent, pendingResult] = await Promise.all([
    admin
      .from('task_completions')
      .select('member_id, stars:stars_earned.sum()')
      .in('member_id', memberFilter),
    admin
      .from('reward_redemptions')
      .select('member_id, stars:stars_spent.sum()')
      .in('member_id', memberFilter)
      .eq('status', 'approved'),
    admin
      .from('reward_redemptions')
      .select('*')
      .in('reward_id', rewardFilter)
      .eq('status', 'pending')
      .order('created_at', { ascending: false }),
  ] as const)

  const earnedByMember = new Map<string, number>(
    ((earned.data ?? []) as StarSumRow[]).map((r) => [r.member_id, Number(r.stars ?? 0)])
  )
  const spentByMember = new Map<string, number>(
    ((spent.data ?? []) as StarSumRow[]).map((r) => [r.member_id, Number(r.stars ?? 0)])
  )

  const balances: Record<string, number> = {}
  for (const id of memberIds) {
    balances[id] = (earnedByMember.get(id) ?? 0) - (spentByMember.get(id) ?? 0)
  }

  const pending = pendingResult.data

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

  if (pending && pending.length > 0) {
    const memberMap = new Map<string, { id: string; name: string; color: string }>(
      (members ?? []).map((m) => [m.id, { id: m.id, name: m.name, color: m.color }])
    )
    const rewardMap = new Map<string, { id: string; title: string; star_cost: number }>(
      (rewards ?? []).map((r) => [r.id, { id: r.id, title: r.title, star_cost: r.star_cost }])
    )

    pendingRedemptions = (pending as unknown as typeof pendingRedemptions).map((r) => ({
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
