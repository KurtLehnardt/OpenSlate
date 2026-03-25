import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getActiveDriveToken } from '@/lib/google-drive'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Proxy Google Drive thumbnails through our server.
 * Google Drive thumbnail URLs require auth headers that browsers can't send via <img>.
 * Usage: /api/import/google-docs/thumbnail?url=<encoded-url>
 */
export async function GET(request: NextRequest) {
  const url = request.nextUrl.searchParams.get('url')
  if (!url) {
    return new NextResponse('Missing url parameter', { status: 400 })
  }

  // Auth check
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return new NextResponse('Unauthorized', { status: 401 })
  }

  const admin = createAdminClient()
  const { data: member } = await admin
    .from('members')
    .select('id')
    .eq('user_id', user.id)
    .limit(1)
    .single()
  if (!member) {
    return new NextResponse('Forbidden', { status: 403 })
  }

  // Get Drive token to authenticate the thumbnail request
  const token = await getActiveDriveToken(member.id)
  if (!token) {
    return new NextResponse('Google Drive not connected', { status: 401 })
  }

  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    })

    if (!res.ok) {
      return new NextResponse('Failed to fetch thumbnail', { status: res.status })
    }

    const contentType = res.headers.get('content-type') || 'image/jpeg'
    const buffer = await res.arrayBuffer()

    return new NextResponse(buffer, {
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=3600', // cache 1 hour
      },
    })
  } catch {
    return new NextResponse('Failed to proxy thumbnail', { status: 500 })
  }
}
