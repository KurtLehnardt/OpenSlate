import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { redirect } from 'next/navigation'
import { MemberList } from './member-list'

export default async function MembersPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const admin = createAdminClient()

  const { data: currentMember } = await admin
    .from('members')
    .select('*')
    .eq('user_id', user.id)
    .limit(1)
    .single()

  if (!currentMember) redirect('/household/create')

  const { data: members } = await admin
    .from('members')
    .select('*')
    .eq('household_id', currentMember.household_id)
    .order('created_at', { ascending: true })

  const { data: household } = await admin
    .from('households')
    .select('id, name')
    .eq('id', currentMember.household_id)
    .single()

  if (!household) redirect('/household/create')

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold lg:text-3xl">Household Members</h1>
        <p className="text-muted-foreground mt-1">
          Manage who is part of {household.name}
        </p>
      </div>
      <MemberList
        members={members ?? []}
        currentMember={currentMember}
        householdId={household.id}
      />
    </div>
  )
}
