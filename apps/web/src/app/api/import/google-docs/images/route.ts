import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getActiveDriveToken } from '@/lib/google-drive'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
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
    .select('id, household_id')
    .eq('user_id', user.id)
    .limit(1)
    .single()

  if (!member) {
    return NextResponse.json({ error: 'Member not found' }, { status: 404 })
  }

  const accessToken = await getActiveDriveToken(member.id, member.household_id)
  if (!accessToken) {
    return NextResponse.json({ error: 'Google Drive not connected' }, { status: 401 })
  }

  const { searchParams } = new URL(request.url)
  const pageToken = searchParams.get('pageToken') || undefined

  try {
    const params = new URLSearchParams({
      q: "mimeType contains 'image/' and trashed = false",
      fields: 'files(id,name,thumbnailLink,modifiedTime,mimeType),nextPageToken',
      orderBy: 'modifiedTime desc',
      pageSize: '30',
    })
    if (pageToken) params.set('pageToken', pageToken)

    const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })

    if (!res.ok) {
      const body = await res.text()
      console.error('Drive API error:', body)
      return NextResponse.json({ error: 'Failed to list images' }, { status: 502 })
    }

    const data = await res.json()
    return NextResponse.json({
      files: data.files ?? [],
      nextPageToken: data.nextPageToken,
    })
  } catch (err) {
    console.error('Drive images list error:', err)
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}
