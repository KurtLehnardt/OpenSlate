'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { assertParentalUnlocked } from '@/lib/parental-lock'

export async function getLists(householdId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated', lists: [] }
  }

  const admin = createAdminClient()

  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household', lists: [] }
  }

  const { data: lists, error } = await admin
    .from('lists')
    .select('*')
    .eq('household_id', householdId)
    .order('sort_order', { ascending: true })

  if (error) {
    return { error: error.message, lists: [] }
  }

  if (!lists || lists.length === 0) {
    return { lists: [] }
  }

  // Fetch all items for these lists in a single query instead of N*2 queries
  const listIds = lists.map((l) => l.id)
  const { data: allItems } = await admin
    .from('list_items')
    .select('list_id, checked')
    .in('list_id', listIds)

  const itemCountMap = new Map<string, { total: number; checked: number }>()
  for (const item of allItems ?? []) {
    const entry = itemCountMap.get(item.list_id) ?? { total: 0, checked: 0 }
    entry.total++
    if (item.checked) entry.checked++
    itemCountMap.set(item.list_id, entry)
  }

  const listsWithCounts = lists.map((list) => {
    const counts = itemCountMap.get(list.id) ?? { total: 0, checked: 0 }
    return {
      ...list,
      item_count: counts.total,
      checked_count: counts.checked,
    }
  })

  return { lists: listsWithCounts }
}

export async function getListWithItems(listId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const { data: list, error: listError } = await admin
    .from('lists')
    .select('*')
    .eq('id', listId)
    .single()

  if (listError || !list) {
    return { error: 'List not found' }
  }

  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', list.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  const { data: items, error: itemsError } = await admin
    .from('list_items')
    .select('*')
    .eq('list_id', listId)
    .order('sort_order', { ascending: true })

  if (itemsError) {
    return { error: itemsError.message }
  }

  return { list, items: items ?? [] }
}

export async function createList(formData: FormData) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const householdId = formData.get('householdId') as string
  const name = formData.get('name') as string

  if (!name?.trim()) {
    return { error: 'Name is required' }
  }

  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  // PARENTAL LOCK. Enforced here, in the server action, because this is the
  // only place it cannot be stepped over: the client provider's `withPinCheck`
  // decides what gets rendered, not what the database accepts. Returns an error
  // when the household has a PIN set and this session holds no valid unlock
  // cookie, and falls through after one indexed lookup when no PIN is set.
  const locked = await assertParentalUnlocked(householdId, user.id)
  if (locked) return locked

  // Get max sort_order
  const { data: existing } = await admin
    .from('lists')
    .select('sort_order')
    .eq('household_id', householdId)
    .order('sort_order', { ascending: false })
    .limit(1)

  const nextOrder = existing && existing.length > 0 ? existing[0].sort_order + 1 : 0

  const { data: list, error } = await admin
    .from('lists')
    .insert({
      household_id: householdId,
      name: name.trim(),
      sort_order: nextOrder,
    })
    .select()
    .single()

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/lists')
  return { success: true, list }
}

export async function updateList(formData: FormData) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const listId = formData.get('listId') as string
  const name = formData.get('name') as string

  if (!name?.trim()) {
    return { error: 'Name is required' }
  }

  const { data: existingList } = await admin
    .from('lists')
    .select('household_id')
    .eq('id', listId)
    .single()

  if (!existingList) {
    return { error: 'List not found' }
  }

  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', existingList.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  // PARENTAL LOCK. Enforced here, in the server action, because this is the
  // only place it cannot be stepped over: the client provider's `withPinCheck`
  // decides what gets rendered, not what the database accepts. Returns an error
  // when the household has a PIN set and this session holds no valid unlock
  // cookie, and falls through after one indexed lookup when no PIN is set.
  const locked = await assertParentalUnlocked(existingList.household_id, user.id)
  if (locked) return locked

  const { data: list, error } = await admin
    .from('lists')
    .update({ name: name.trim() })
    .eq('id', listId)
    .select()
    .single()

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/lists')
  return { success: true, list }
}

export async function deleteList(listId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const { data: existingList } = await admin
    .from('lists')
    .select('household_id, is_default')
    .eq('id', listId)
    .single()

  if (!existingList) {
    return { error: 'List not found' }
  }

  if (existingList.is_default) {
    return { error: 'Cannot delete the default list' }
  }

  const { data: callerMember } = await admin
    .from('members')
    .select('id, role')
    .eq('household_id', existingList.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  if (callerMember.role !== 'admin') {
    return { error: 'Only admins can delete lists' }
  }

  // PARENTAL LOCK. Enforced here, in the server action, because this is the
  // only place it cannot be stepped over: the client provider's `withPinCheck`
  // decides what gets rendered, not what the database accepts. Returns an error
  // when the household has a PIN set and this session holds no valid unlock
  // cookie, and falls through after one indexed lookup when no PIN is set.
  const locked = await assertParentalUnlocked(existingList.household_id, user.id)
  if (locked) return locked

  // list_items FK has ON DELETE CASCADE — no manual delete needed
  const { error } = await admin.from('lists').delete().eq('id', listId)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/lists')
  return { success: true }
}

export async function addItem(formData: FormData) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const listId = formData.get('list_id') as string
  const text = formData.get('text') as string

  if (!text?.trim()) {
    return { error: 'Text is required' }
  }

  const { data: list } = await admin
    .from('lists')
    .select('household_id')
    .eq('id', listId)
    .single()

  if (!list) {
    return { error: 'List not found' }
  }

  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', list.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  // PARENTAL LOCK. Enforced here, in the server action, because this is the
  // only place it cannot be stepped over: the client provider's `withPinCheck`
  // decides what gets rendered, not what the database accepts. Returns an error
  // when the household has a PIN set and this session holds no valid unlock
  // cookie, and falls through after one indexed lookup when no PIN is set.
  const locked = await assertParentalUnlocked(list.household_id, user.id)
  if (locked) return locked

  // Get max sort_order for unchecked items
  const { data: existing } = await admin
    .from('list_items')
    .select('sort_order')
    .eq('list_id', listId)
    .eq('checked', false)
    .order('sort_order', { ascending: false })
    .limit(1)

  const nextOrder = existing && existing.length > 0 ? existing[0].sort_order + 1 : 0

  const { data: item, error } = await admin
    .from('list_items')
    .insert({
      list_id: listId,
      text: text.trim(),
      sort_order: nextOrder,
    })
    .select()
    .single()

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/lists')
  return { success: true, item }
}

export async function updateItem(formData: FormData) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const itemId = formData.get('itemId') as string
  const text = formData.get('text') as string | null
  const checkedStr = formData.get('checked') as string | null

  // Verify household membership
  const { data: existingItem } = await admin
    .from('list_items')
    .select('list_id')
    .eq('id', itemId)
    .single()

  if (!existingItem) {
    return { error: 'Item not found' }
  }

  const { data: list } = await admin
    .from('lists')
    .select('household_id')
    .eq('id', existingItem.list_id)
    .single()

  if (!list) {
    return { error: 'List not found' }
  }

  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', list.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  // PARENTAL LOCK. Enforced here, in the server action, because this is the
  // only place it cannot be stepped over: the client provider's `withPinCheck`
  // decides what gets rendered, not what the database accepts. Returns an error
  // when the household has a PIN set and this session holds no valid unlock
  // cookie, and falls through after one indexed lookup when no PIN is set.
  const locked = await assertParentalUnlocked(list.household_id, user.id)
  if (locked) return locked

  const updateData: Record<string, unknown> = {}
  if (text !== null) updateData.text = text.trim()
  if (checkedStr !== null) updateData.checked = checkedStr === 'true'

  const { data: item, error } = await admin
    .from('list_items')
    .update(updateData)
    .eq('id', itemId)
    .select()
    .single()

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/lists')
  return { success: true, item }
}

export async function deleteItem(itemId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  // Verify household membership
  const { data: existingItem } = await admin
    .from('list_items')
    .select('list_id')
    .eq('id', itemId)
    .single()

  if (!existingItem) {
    return { error: 'Item not found' }
  }

  const { data: list } = await admin
    .from('lists')
    .select('household_id')
    .eq('id', existingItem.list_id)
    .single()

  if (!list) {
    return { error: 'List not found' }
  }

  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', list.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  // PARENTAL LOCK. Enforced here, in the server action, because this is the
  // only place it cannot be stepped over: the client provider's `withPinCheck`
  // decides what gets rendered, not what the database accepts. Returns an error
  // when the household has a PIN set and this session holds no valid unlock
  // cookie, and falls through after one indexed lookup when no PIN is set.
  const locked = await assertParentalUnlocked(list.household_id, user.id)
  if (locked) return locked

  const { error } = await admin.from('list_items').delete().eq('id', itemId)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/lists')
  return { success: true }
}

export async function toggleItem(itemId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  // Get current state
  const { data: item } = await admin
    .from('list_items')
    .select('checked, list_id')
    .eq('id', itemId)
    .single()

  if (!item) {
    return { error: 'Item not found' }
  }

  // Verify household membership
  const { data: list } = await admin
    .from('lists')
    .select('household_id')
    .eq('id', item.list_id)
    .single()

  if (!list) {
    return { error: 'List not found' }
  }

  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', list.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  const { data: updated, error } = await admin
    .from('list_items')
    .update({ checked: !item.checked })
    .eq('id', itemId)
    .select()
    .single()

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/lists')
  return { success: true, item: updated }
}

export async function reorderItems(items: { id: string; sort_order: number }[]) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  if (items.length === 0) {
    return { success: true }
  }

  // Verify household membership via first item
  const { data: firstItem } = await admin
    .from('list_items')
    .select('list_id')
    .eq('id', items[0].id)
    .single()

  if (!firstItem) {
    return { error: 'Item not found' }
  }

  const { data: list } = await admin
    .from('lists')
    .select('household_id')
    .eq('id', firstItem.list_id)
    .single()

  if (!list) {
    return { error: 'List not found' }
  }

  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', list.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  // PARENTAL LOCK. Enforced here, in the server action, because this is the
  // only place it cannot be stepped over: the client provider's `withPinCheck`
  // decides what gets rendered, not what the database accepts. Returns an error
  // when the household has a PIN set and this session holds no valid unlock
  // cookie, and falls through after one indexed lookup when no PIN is set.
  const locked = await assertParentalUnlocked(list.household_id, user.id)
  if (locked) return locked

  // Validate all items belong to the same list
  const itemIds = items.map((i) => i.id)
  const { data: fetchedItems, error: fetchItemsError } = await admin
    .from('list_items')
    .select('id, list_id')
    .in('id', itemIds)

  if (fetchItemsError || !fetchedItems) {
    return { error: 'Failed to verify items' }
  }

  if (fetchedItems.length !== itemIds.length) {
    return { error: 'One or more items not found' }
  }

  const uniqueListIds = new Set(fetchedItems.map((i) => i.list_id))
  if (uniqueListIds.size !== 1 || !uniqueListIds.has(firstItem.list_id)) {
    return { error: 'All items must belong to the same list' }
  }

  // Batch update sort orders
  const results = await Promise.all(
    items.map(({ id, sort_order }) =>
      admin.from('list_items').update({ sort_order }).eq('id', id)
    )
  )

  const failed = results.find((r) => r.error)
  if (failed?.error) {
    return { error: failed.error.message }
  }

  revalidatePath('/lists')
  return { success: true }
}

export async function clearChecked(listId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  // Verify household membership
  const { data: list } = await admin
    .from('lists')
    .select('household_id')
    .eq('id', listId)
    .single()

  if (!list) {
    return { error: 'List not found' }
  }

  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', list.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  // PARENTAL LOCK. Enforced here, in the server action, because this is the
  // only place it cannot be stepped over: the client provider's `withPinCheck`
  // decides what gets rendered, not what the database accepts. Returns an error
  // when the household has a PIN set and this session holds no valid unlock
  // cookie, and falls through after one indexed lookup when no PIN is set.
  const locked = await assertParentalUnlocked(list.household_id, user.id)
  if (locked) return locked

  const { error } = await admin
    .from('list_items')
    .delete()
    .eq('list_id', listId)
    .eq('checked', true)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/lists')
  return { success: true }
}

export async function ensureDefaultList(householdId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  // Verify membership for the supplied householdId
  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  // Check if any lists exist
  const { data: existing } = await admin
    .from('lists')
    .select('id')
    .eq('household_id', householdId)
    .limit(1)

  if (existing && existing.length > 0) {
    return { exists: true }
  }

  // Create default grocery list
  const { data: list, error } = await admin
    .from('lists')
    .insert({
      household_id: householdId,
      name: 'Grocery List',
      is_default: true,
      sort_order: 0,
    })
    .select()
    .single()

  if (error) {
    return { error: error.message }
  }

  return { success: true, list }
}
