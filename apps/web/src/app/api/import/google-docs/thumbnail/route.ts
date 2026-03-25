import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getActiveDriveToken } from '@/lib/google-drive'
import { getActivePhotosToken } from '@/lib/google-photos'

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

  // Try Drive token first, then Photos token (different scopes for different URLs)
  const driveToken = await getActiveDriveToken(member.id)
  const photosToken = await getActivePhotosToken(member.id)

  if (!driveToken && !photosToken) {
    return new NextResponse('No Google connection found', { status: 401 })
  }

  try {
    // Try with Drive token first
    let res: Response | null = null
    if (driveToken) {
      res = await fetch(url, { headers: { Authorization: `Bearer ${driveToken}` } })
    }

    // If Drive token failed or missing, try Photos token
    if ((!res || !res.ok) && photosToken) {
      res = await fetch(url, { headers: { Authorization: `Bearer ${photosToken}` } })
    }

    // Last resort: try without auth (some Google URLs are public)
    if (!res || !res.ok) {
      res = await fetch(url)
    }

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
