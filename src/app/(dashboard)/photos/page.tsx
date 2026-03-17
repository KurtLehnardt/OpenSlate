import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { redirect } from 'next/navigation'
import { PhotosView } from '@/components/photos/photos-view'

export default async function PhotosPage() {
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

  // Fetch albums and media in parallel
  const [albumsResult, mediaResult] = await Promise.all([
    admin
      .from('albums')
      .select('*')
      .eq('household_id', householdId)
      .order('created_at', { ascending: false }),
    admin
      .from('media')
      .select('*')
      .eq('household_id', householdId)
      .order('created_at', { ascending: false }),
  ])

  return (
    <PhotosView
      initialMedia={mediaResult.data ?? []}
      initialAlbums={albumsResult.data ?? []}
      householdId={householdId}
      memberId={member.id}
      supabaseUrl={process.env.NEXT_PUBLIC_SUPABASE_URL!}
    />
  )
}
