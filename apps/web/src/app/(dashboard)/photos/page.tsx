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

  // Check premium status
  const { data: household } = await admin
    .from('households')
    .select('is_premium')
    .eq('id', householdId)
    .single()
  const isPremium = !!household?.is_premium

  // Fetch albums, media, and connection status in parallel
  const [albumsResult, mediaResult, driveConnResult] = await Promise.all([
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
    admin
      .from('google_drive_connections')
      .select('id, photos_connected')
      .eq('member_id', member.id)
      .limit(1),
  ])

  const driveConnected = (driveConnResult.data?.length ?? 0) > 0
  const photosConnected = driveConnResult.data?.some((c: any) => c.photos_connected) ?? false

  // Generate signed URLs for each media item (bucket is private)
  const mediaWithUrls = await Promise.all(
    (mediaResult.data ?? []).map(async (m: any) => {
      // Google Photos reference — proxy through thumbnail endpoint
      if (m.google_photos_id && m.google_photos_base_url) {
        return {
          ...m,
          url: `/api/import/google-docs/thumbnail?url=${encodeURIComponent(m.google_photos_base_url + '=w2048-h2048')}`,
          thumbnailUrl: `/api/import/google-docs/thumbnail?url=${encodeURIComponent(m.google_photos_base_url + '=w400-h400-c')}`,
        }
      }
      // Regular Supabase storage file
      const { data: urlData } = await admin.storage
        .from('media')
        .createSignedUrl(m.storage_path, 3600)
      const { data: thumbData } = m.thumbnail_path
        ? await admin.storage.from('media').createSignedUrl(m.thumbnail_path, 3600)
        : { data: null }
      return {
        ...m,
        url: urlData?.signedUrl ?? '',
        thumbnailUrl: thumbData?.signedUrl ?? '',
      }
    })
  )

  return (
    <PhotosView
      initialMedia={mediaWithUrls}
      initialAlbums={albumsResult.data ?? []}
      householdId={householdId}
      memberId={member.id}
      driveConnected={driveConnected}
      photosConnected={photosConnected}
      isPremium={isPremium}
      role={member.role}
    />
  )
}
