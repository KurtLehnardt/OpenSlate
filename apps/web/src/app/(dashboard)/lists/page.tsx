import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { redirect } from 'next/navigation'
import { ListsView } from '@/components/lists/lists-view'
import { isE2ETestMode } from '@/lib/e2e-helpers'

export default async function ListsPage() {
  if (isE2ETestMode()) {
    return <ListsView initialLists={[]} initialItems={[]} initialSelectedListId={null} />
  }

  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const admin = createAdminClient()

  const { data: member } = await admin
    .from('members')
    .select('id, household_id')
    .eq('user_id', user.id)
    .limit(1)
    .single()

  if (!member) redirect('/household/create')

  // Fetch lists — also check if any exist
  const { data: lists } = await admin
    .from('lists')
    .select('*')
    .eq('household_id', member.household_id)
    .order('sort_order', { ascending: true })

  if (!lists || lists.length === 0) {
    await admin.from('lists').insert({
      household_id: member.household_id,
      name: 'Grocery List',
      is_default: true,
      sort_order: 0,
    })
    // Re-fetch after insert
    const { data: newLists } = await admin
      .from('lists')
      .select('*')
      .eq('household_id', member.household_id)
      .order('sort_order', { ascending: true })

    const firstList = newLists?.[0]
    return (
      <ListsView
        initialLists={(newLists ?? []).map((l) => ({ ...l, item_count: 0, checked_count: 0 }))}
        initialItems={[]}
        initialSelectedListId={firstList?.id ?? null}
      />
    )
  }

  // Fetch ALL list items in a single query instead of N+1 per-list queries
  const listIds = lists.map((l) => l.id)
  const { data: allItems } = await admin
    .from('list_items')
    .select('*')
    .in('list_id', listIds)
    .order('sort_order', { ascending: true })

  const itemsByList = new Map<string, typeof allItems>()
  for (const item of allItems ?? []) {
    const existing = itemsByList.get(item.list_id) ?? []
    existing.push(item)
    itemsByList.set(item.list_id, existing)
  }

  const listsWithCounts = lists.map((list) => {
    const items = itemsByList.get(list.id) ?? []
    return {
      ...list,
      item_count: items.length,
      checked_count: items.filter((i) => i.checked).length,
    }
  })

  const firstList = listsWithCounts[0]
  const initialItems = firstList ? (itemsByList.get(firstList.id) ?? []) : []

  return (
    <ListsView
      initialLists={listsWithCounts}
      initialItems={initialItems}
      initialSelectedListId={firstList?.id ?? null}
    />
  )
}
