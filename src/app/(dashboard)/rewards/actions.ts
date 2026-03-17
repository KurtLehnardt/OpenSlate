'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'

export async function getRewards(householdId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated', rewards: [] }
  }

  const { data: callerMember } = await supabase
    .from('members')
    .select('id')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household', rewards: [] }
  }

  const { data: rewards, error } = await supabase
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

  const householdId = formData.get('householdId') as string
  const title = formData.get('title') as string
  const description = formData.get('description') as string | null
  const starCost = parseInt(formData.get('star_cost') as string) || 1
  const imageUrl = formData.get('image_url') as string | null

  if (!title?.trim()) {
    return { error: 'Title is required' }
  }

  const { data: callerMember } = await supabase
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

  const { data: reward, error } = await supabase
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

  const rewardId = formData.get('rewardId') as string
  const title = formData.get('title') as string
  const description = formData.get('description') as string | null
  const starCost = parseInt(formData.get('star_cost') as string) || 1
  const imageUrl = formData.get('image_url') as string | null

  if (!title?.trim()) {
    return { error: 'Title is required' }
  }

  const { data: existingReward } = await supabase
    .from('rewards')
    .select('household_id')
    .eq('id', rewardId)
    .single()

  if (!existingReward) {
    return { error: 'Reward not found' }
  }

  const { data: callerMember } = await supabase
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

  const { data: reward, error } = await supabase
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

  const { data: existingReward } = await supabase
    .from('rewards')
    .select('household_id')
    .eq('id', rewardId)
    .single()

  if (!existingReward) {
    return { error: 'Reward not found' }
  }

  const { data: callerMember } = await supabase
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
  const { error } = await supabase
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

  // Sum stars earned from task completions
  const { data: completions } = await supabase
    .from('task_completions')
    .select('stars_earned')
    .eq('member_id', memberId)

  const totalEarned = (completions ?? []).reduce((sum, c) => sum + c.stars_earned, 0)

  // Sum stars spent from approved redemptions
  const { data: redemptions } = await supabase
    .from('reward_redemptions')
    .select('stars_spent')
    .eq('member_id', memberId)
    .eq('status', 'approved')

  const totalSpent = (redemptions ?? []).reduce((sum, r) => sum + r.stars_spent, 0)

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

  // Get all members in household
  const { data: members } = await supabase
    .from('members')
    .select('id')
    .eq('household_id', householdId)

  if (!members) {
    return { balances: {} }
  }

  const memberIds = members.map((m) => m.id)

  // Get all task completions for these members
  const { data: completions } = await supabase
    .from('task_completions')
    .select('member_id, stars_earned')
    .in('member_id', memberIds)

  // Get all approved redemptions for these members
  const { data: redemptions } = await supabase
    .from('reward_redemptions')
    .select('member_id, stars_spent')
    .in('member_id', memberIds)
    .eq('status', 'approved')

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

  // Get the reward
  const { data: reward } = await supabase
    .from('rewards')
    .select('*')
    .eq('id', rewardId)
    .eq('is_active', true)
    .single()

  if (!reward) {
    return { error: 'Reward not found' }
  }

  // Check caller is a member of this household
  const { data: callerMember } = await supabase
    .from('members')
    .select('id')
    .eq('household_id', reward.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  // Check balance
  const { balance } = await getStarBalance(memberId)
  if (balance < reward.star_cost) {
    return { error: `Not enough stars. Need ${reward.star_cost}, have ${balance}.` }
  }

  // Create pending redemption
  const { data: redemption, error } = await supabase
    .from('reward_redemptions')
    .insert({
      reward_id: rewardId,
      member_id: memberId,
      stars_spent: reward.star_cost,
      status: 'pending',
    })
    .select()
    .single()

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/rewards')
  return { success: true, redemption }
}

export async function approveRedemption(redemptionId: string, approverId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  // Get the redemption with reward info
  const { data: redemption } = await supabase
    .from('reward_redemptions')
    .select('*, reward:rewards(*)')
    .eq('id', redemptionId)
    .single()

  if (!redemption) {
    return { error: 'Redemption not found' }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const reward = (redemption as any).reward

  // Check caller is admin in this household
  const { data: callerMember } = await supabase
    .from('members')
    .select('id, role')
    .eq('household_id', reward.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember || callerMember.role !== 'admin') {
    return { error: 'Only admins can approve redemptions' }
  }

  const { error } = await supabase
    .from('reward_redemptions')
    .update({
      status: 'approved',
      approved_by: approverId,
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

  // Get the redemption with reward info
  const { data: redemption } = await supabase
    .from('reward_redemptions')
    .select('*, reward:rewards(*)')
    .eq('id', redemptionId)
    .single()

  if (!redemption) {
    return { error: 'Redemption not found' }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const reward = (redemption as any).reward

  // Check caller is admin in this household
  const { data: callerMember } = await supabase
    .from('members')
    .select('id, role')
    .eq('household_id', reward.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember || callerMember.role !== 'admin') {
    return { error: 'Only admins can reject redemptions' }
  }

  const { error } = await supabase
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

  const { data: callerMember } = await supabase
    .from('members')
    .select('id')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household', redemptions: [] }
  }

  // Get rewards for this household
  const { data: rewards } = await supabase
    .from('rewards')
    .select('id, title, star_cost')
    .eq('household_id', householdId)

  if (!rewards || rewards.length === 0) {
    return { redemptions: [] }
  }

  const rewardIds = rewards.map((r) => r.id)

  const { data: redemptions, error } = await supabase
    .from('reward_redemptions')
    .select('*')
    .in('reward_id', rewardIds)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })

  if (error) {
    return { error: error.message, redemptions: [] }
  }

  // Get member names
  const { data: members } = await supabase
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
