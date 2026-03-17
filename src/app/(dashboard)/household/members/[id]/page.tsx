import { createClient } from '@/lib/supabase/server'
import { redirect, notFound } from 'next/navigation'
import { MemberProfile } from './profile'

export default async function MemberProfilePage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const { data: currentMember } = await supabase
    .from('members')
    .select('*')
    .eq('user_id', user.id)
    .limit(1)
    .single()

  if (!currentMember) redirect('/household/create')

  const { data: member } = await supabase
    .from('members')
    .select('*')
    .eq('id', id)
    .eq('household_id', currentMember.household_id)
    .single()

  if (!member) notFound()

  return (
    <MemberProfile
      member={member}
      currentMember={currentMember}
      householdId={currentMember.household_id}
    />
  )
}
