'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'

export async function getRewards(householdId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated', rewards: [] }
  }

  const admin = createAdminClient()

  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household', rewards: [] }
  }

  const { data: rewards, error } = await admin
    .from('rewards')
    .select('*')
    .eq('household_id', householdId)
    .eq('is_active', true)
    .order('star_cost', { ascending: true })

  if (error) {
    return { error: error.message, rewards: [] }
  }

  return { rewards: rewards ?? [] }
}

export async function createReward(formData: FormData) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const householdId = formData.get('householdId') as string
  const title = formData.get('title') as string
  const description = formData.get('description') as string | null
  const starCost = parseInt(formData.get('star_cost') as string) || 1
  const imageUrl = formData.get('image_url') as string | null

  if (!title?.trim()) {
    return { error: 'Title is required' }
  }

  const { data: callerMember } = await admin
    .from('members')
    .select('id, role')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  if (callerMember.role !== 'admin') {
    return { error: 'Only admins can create rewards' }
  }

  const { data: reward, error } = await admin
    .from('rewards')
    .insert({
      household_id: householdId,
      title: title.trim(),
      description: description?.trim() || null,
      star_cost: starCost,
      image_url: imageUrl?.trim() || null,
    })
    .select()
    .single()

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/rewards')
  return { success: true, reward }
}

export async function updateReward(formData: FormData) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const rewardId = formData.get('rewardId') as string
  const title = formData.get('title') as string
  const description = formData.get('description') as string | null
  const starCost = parseInt(formData.get('star_cost') as string) || 1
  const imageUrl = formData.get('image_url') as string | null

  if (!title?.trim()) {
    return { error: 'Title is required' }
  }

  const { data: existingReward } = await admin
    .from('rewards')
    .select('household_id')
    .eq('id', rewardId)
    .single()

  if (!existingReward) {
    return { error: 'Reward not found' }
  }

  const { data: callerMember } = await admin
    .from('members')
    .select('id, role')
    .eq('household_id', existingReward.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  if (callerMember.role !== 'admin') {
    return { error: 'Only admins can update rewards' }
  }

  const { data: reward, error } = await admin
    .from('rewards')
    .update({
      title: title.trim(),
      description: description?.trim() || null,
      star_cost: starCost,
      image_url: imageUrl?.trim() || null,
    })
    .eq('id', rewardId)
    .select()
    .single()

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/rewards')
  return { success: true, reward }
}

export async function deleteReward(rewardId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const { data: existingReward } = await admin
    .from('rewards')
    .select('household_id')
    .eq('id', rewardId)
    .single()

  if (!existingReward) {
    return { error: 'Reward not found' }
  }

  const { data: callerMember } = await admin
    .from('members')
    .select('id, role')
    .eq('household_id', existingReward.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  if (callerMember.role !== 'admin') {
    return { error: 'Only admins can delete rewards' }
  }

  // Soft delete
  const { error } = await admin
    .from('rewards')
    .update({ is_active: false })
    .eq('id', rewardId)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/rewards')
  return { success: true }
}

export async function getStarBalance(memberId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated', balance: 0 }
  }

  const admin = createAdminClient()

  // Verify caller belongs to same household as the member
  const { data: targetMember } = await admin
    .from('members')
    .select('household_id')
    .eq('id', memberId)
    .single()

  if (!targetMember) {
    return { error: 'Member not found', balance: 0 }
  }

  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', targetMember.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household', balance: 0 }
  }

  // DB-level aggregation for stars earned
  const { data: earnedRows } = await admin
    .from('task_completions')
    .select('stars_earned')
    .eq('member_id', memberId)

  const totalEarned = (earnedRows ?? []).reduce((sum: number, c: { stars_earned: number }) => sum + c.stars_earned, 0)

  // DB-level aggregation for stars spent (pending + approved)
  const { data: spentRows } = await admin
    .from('reward_redemptions')
    .select('stars_spent')
    .eq('member_id', memberId)
    .in('status', ['pending', 'approved'])

  const totalSpent = (spentRows ?? []).reduce((sum: number, r: { stars_spent: number }) => sum + r.stars_spent, 0)

  return { balance: totalEarned - totalSpent }
}

export async function getMemberBalances(householdId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated', balances: {} }
  }

  const admin = createAdminClient()

  // Verify caller is a member of the specified household
  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household', balances: {} }
  }

  // Get all members in household
  const { data: members } = await admin
    .from('members')
    .select('id')
    .eq('household_id', householdId)

  if (!members) {
    return { balances: {} }
  }

  const memberIds = members.map((m) => m.id)

  // Get all task completions for these members
  const { data: completions } = await admin
    .from('task_completions')
    .select('member_id, stars_earned')
    .in('member_id', memberIds)

  // Get all pending + approved redemptions for these members (aligned with getStarBalance)
  const { data: redemptions } = await admin
    .from('reward_redemptions')
    .select('member_id, stars_spent')
    .in('member_id', memberIds)
    .in('status', ['pending', 'approved'])

  const balances: Record<string, number> = {}

  for (const id of memberIds) {
    const earned = (completions ?? [])
      .filter((c) => c.member_id === id)
      .reduce((sum, c) => sum + c.stars_earned, 0)
    const spent = (redemptions ?? [])
      .filter((r) => r.member_id === id)
      .reduce((sum, r) => sum + r.stars_spent, 0)
    balances[id] = earned - spent
  }

  return { balances }
}

export async function redeemReward(rewardId: string, memberId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  // Get the reward
  const { data: reward } = await admin
    .from('rewards')
    .select('*')
    .eq('id', rewardId)
    .eq('is_active', true)
    .single()

  if (!reward) {
    return { error: 'Reward not found' }
  }

  // Verify caller is a member of this household and matches the supplied memberId
  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', reward.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  if (callerMember.id !== memberId) {
    return { error: 'You can only redeem rewards for yourself' }
  }

  // Atomic star deduction via RPC — checks balance and inserts redemption in one transaction
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: success, error: rpcError } = await (admin as any).rpc('deduct_stars', {
    p_member_id: memberId,
    p_reward_id: rewardId,
    p_stars_cost: reward.star_cost,
  })

  if (rpcError) {
    return { error: rpcError.message }
  }

  if (!success) {
    return { error: `Not enough stars. Need ${reward.star_cost} stars.` }
  }

  revalidatePath('/rewards')
  return { success: true }
}

export async function approveRedemption(redemptionId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  // Get the redemption with reward info
  const { data: redemption } = await admin
    .from('reward_redemptions')
    .select('*, reward:rewards(*)')
    .eq('id', redemptionId)
    .single()

  if (!redemption) {
    return { error: 'Redemption not found' }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const reward = (redemption as any).reward

  if (!reward) {
    return { error: 'Associated reward not found' }
  }

  // Check caller is admin in this household
  const { data: callerMember } = await admin
    .from('members')
    .select('id, role')
    .eq('household_id', reward.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember || callerMember.role !== 'admin') {
    return { error: 'Only admins can approve redemptions' }
  }

  // Re-check balance before approving to prevent race conditions
  const { balance } = await getStarBalance(redemption.member_id)
  if (balance < redemption.stars_spent) {
    // Auto-reject if insufficient balance
    await admin
      .from('reward_redemptions')
      .update({ status: 'rejected' })
      .eq('id', redemptionId)

    revalidatePath('/rewards')
    return { error: `Insufficient stars. Need ${redemption.stars_spent}, have ${balance}. Redemption auto-rejected.` }
  }

  const { error } = await admin
    .from('reward_redemptions')
    .update({
      status: 'approved',
      approved_by: callerMember.id,
    })
    .eq('id', redemptionId)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/rewards')
  return { success: true }
}

export async function rejectRedemption(redemptionId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  // Get the redemption with reward info
  const { data: redemption } = await admin
    .from('reward_redemptions')
    .select('*, reward:rewards(*)')
    .eq('id', redemptionId)
    .single()

  if (!redemption) {
    return { error: 'Redemption not found' }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const reward = (redemption as any).reward

  if (!reward) {
    return { error: 'Associated reward not found' }
  }

  // Check caller is admin in this household
  const { data: callerMember } = await admin
    .from('members')
    .select('id, role')
    .eq('household_id', reward.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember || callerMember.role !== 'admin') {
    return { error: 'Only admins can reject redemptions' }
  }

  const { error } = await admin
    .from('reward_redemptions')
    .update({ status: 'rejected' })
    .eq('id', redemptionId)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/rewards')
  return { success: true }
}

export async function getPendingRedemptions(householdId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated', redemptions: [] }
  }

  const admin = createAdminClient()

  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household', redemptions: [] }
  }

  // Get rewards for this household
  const { data: rewards } = await admin
    .from('rewards')
    .select('id, title, star_cost')
    .eq('household_id', householdId)

  if (!rewards || rewards.length === 0) {
    return { redemptions: [] }
  }

  const rewardIds = rewards.map((r) => r.id)

  const { data: redemptions, error } = await admin
    .from('reward_redemptions')
    .select('*')
    .in('reward_id', rewardIds)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })

  if (error) {
    return { error: error.message, redemptions: [] }
  }

  // Get member names
  const { data: members } = await admin
    .from('members')
    .select('id, name, color')
    .eq('household_id', householdId)

  const memberMap = new Map((members ?? []).map((m) => [m.id, m]))
  const rewardMap = new Map(rewards.map((r) => [r.id, r]))

  const enriched = (redemptions ?? []).map((r) => ({
    ...r,
    member: memberMap.get(r.member_id) ?? null,
    reward: rewardMap.get(r.reward_id) ?? null,
  }))

  return { redemptions: enriched }
}
