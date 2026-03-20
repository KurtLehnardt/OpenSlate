import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { redirect } from 'next/navigation'
import { ListsView } from '@/components/lists/lists-view'

export default async function ListsPage() {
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

  // Check if any lists exist, create default if not
  const { data: existingLists } = await admin
    .from('lists')
    .select('id')
    .eq('household_id', member.household_id)
    .limit(1)

  if (!existingLists || existingLists.length === 0) {
    await admin.from('lists').insert({
      household_id: member.household_id,
      name: 'Grocery List',
      is_default: true,
      sort_order: 0,
    })
  }

  // Fetch all lists
  const { data: lists } = await admin
    .from('lists')
    .select('*')
    .eq('household_id', member.household_id)
    .order('sort_order', { ascending: true })

  // Get item counts
  const listsWithCounts = await Promise.all(
    (lists ?? []).map(async (list) => {
      const { count: totalCount } = await admin
        .from('list_items')
        .select('*', { count: 'exact', head: true })
        .eq('list_id', list.id)

      const { count: checkedCount } = await admin
        .from('list_items')
        .select('*', { count: 'exact', head: true })
        .eq('list_id', list.id)
        .eq('checked', true)

      return {
        ...list,
        item_count: totalCount ?? 0,
        checked_count: checkedCount ?? 0,
      }
    })
  )

  // Fetch items for the first list
  const firstList = listsWithCounts[0]
  let initialItems: Array<{
    id: string
    list_id: string
    text: string
    checked: boolean
    sort_order: number
    created_at: string
  }> = []

  if (firstList) {
    const { data: items } = await admin
      .from('list_items')
      .select('*')
      .eq('list_id', firstList.id)
      .order('sort_order', { ascending: true })

    initialItems = items ?? []
  }

  return (
    <ListsView
      initialLists={listsWithCounts}
      initialItems={initialItems}
      initialSelectedListId={firstList?.id ?? null}
    />
  )
}
