import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getActivePhotosToken, listGooglePhotosAlbums, listGooglePhotos } from '@/lib/google-photos'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const householdId = searchParams.get('householdId')
  const albumId = searchParams.get('albumId') || undefined
  const pageToken = searchParams.get('pageToken') || undefined
  const mode = searchParams.get('mode') || 'photos' // 'photos' | 'albums'

  if (!householdId) {
    return NextResponse.json({ error: 'householdId is required' }, { status: 400 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  }

  const admin = createAdminClient()

  const { data: member } = await admin
    .from('members')
    .select('id')
    .eq('user_id', user.id)
    .eq('household_id', householdId)
    .single()

  if (!member) {
    return NextResponse.json({ error: 'Member not found' }, { status: 404 })
  }

  const token = await getActivePhotosToken(member.id)
  if (!token) {
    return NextResponse.json({ error: 'Google Photos not connected' }, { status: 401 })
  }

  try {
    if (mode === 'albums') {
      const data = await listGooglePhotosAlbums(token, pageToken)
      return NextResponse.json(data)
    } else {
      const data = await listGooglePhotos(token, albumId, pageToken)
      return NextResponse.json(data)
    }
  } catch (err) {
    console.error('Google Photos API error:', err)
    return NextResponse.json({ error: 'Failed to fetch from Google Photos' }, { status: 500 })
  }
}
