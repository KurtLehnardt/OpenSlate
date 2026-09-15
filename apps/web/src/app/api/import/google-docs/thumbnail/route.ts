import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getActiveDriveToken } from '@/lib/google-drive'
import { getActivePhotosToken } from '@/lib/google-photos'
import { isAllowedGoogleMediaUrl } from '@/lib/url-validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Response types this proxy is willing to relay under its own origin.
 *
 * Raster only, and deliberately an exact-match set rather than an `image/`
 * prefix test: `image/svg+xml` is also an `image/*` type, and an SVG served
 * same-origin executes script. None of the types below can carry script.
 */
const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
])

/** With `redirect: 'manual'`, a 3xx arrives as a normal response object. */
function isRedirect(res: Response): boolean {
  return res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)
}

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

  // The caller's decrypted Google OAuth token is attached to the outbound
  // request below, so the destination MUST be on the Google host allowlist.
  // Without this, `?url=https://attacker.example/` exfiltrates a live token.
  if (!isAllowedGoogleMediaUrl(url)) {
    return new NextResponse('URL host is not allowed', { status: 400 })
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
    .select('id, household_id')
    .eq('user_id', user.id)
    .limit(1)
    .single()
  if (!member) {
    return new NextResponse('Forbidden', { status: 403 })
  }

  // Try Drive token first, then Photos token (different scopes for different URLs).
  // Only ever the caller's own member record, in its own household.
  const driveToken = await getActiveDriveToken(member.id, member.household_id)
  const photosToken = await getActivePhotosToken(member.id, member.household_id)

  if (!driveToken && !photosToken) {
    return new NextResponse('No Google connection found', { status: 401 })
  }

  try {
    // `redirect: 'manual'` -- the default 'follow' enforces the host allowlist on
    // the FIRST HOP ONLY. Undici does strip the Authorization header on a
    // cross-origin redirect, so a redirect off Google cannot leak the caller's
    // OAuth token, but the response BODY is still relayed back through our origin.
    // A Google open redirect would therefore turn this route into a general-purpose
    // SSRF/content proxy. Refusing to follow removes that residual surface: every
    // byte this handler returns came from a host that passed isAllowedGoogleMediaUrl.
    const fetchThumbnail = (token?: string) =>
      fetch(url, {
        redirect: 'manual',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      })

    // A manual-redirect fetch surfaces 3xx as an ordinary response, so `ok` is
    // false for them and the fallback chain below treats them as a failed attempt.
    // That is the intent: we never chase the Location header.
    let res: Response | null = null
    if (driveToken) {
      res = await fetchThumbnail(driveToken)
    }

    // If Drive token failed or missing, try Photos token
    if ((!res || !res.ok) && photosToken) {
      res = await fetchThumbnail(photosToken)
    }

    // Last resort: try without auth (some Google URLs are public)
    if (!res || !res.ok) {
      res = await fetchThumbnail()
    }

    if (isRedirect(res)) {
      // Explicit, ahead of the generic !ok branch, so the log/status says why.
      console.warn('[thumbnail] refusing to follow redirect from allowlisted host')
      return new NextResponse('Upstream redirected; refusing to follow', { status: 502 })
    }

    if (!res.ok) {
      return new NextResponse('Failed to fetch thumbnail', { status: res.status })
    }

    // Clamp the relayed content type to RASTER images only. This response is
    // served from OUR OWN ORIGIN, so the type decides what the browser will
    // execute here.
    //
    // A `startsWith('image/')` prefix check is not enough: it admits
    // `image/svg+xml`, and an SVG is a script container. The host allowlist is a
    // suffix match on `.googleapis.com`, which `storage.googleapis.com` satisfies
    // -- so an attacker only has to drop an SVG into any public GCS bucket and
    // point this proxy at it to get same-origin JavaScript. `nosniff` does NOT
    // save us: it constrains sniffing, not the declared type, and an SVG served
    // as image/svg+xml still executes its scripts on top-level navigation.
    //
    // An exact allowlist of non-executable raster types is the only safe form.
    // Anything else -- SVG, HTML, XML, video, an absent header -- is relabelled
    // image/jpeg, which no browser will ever execute.
    const upstreamType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
    const contentType = ALLOWED_IMAGE_TYPES.has(upstreamType) ? upstreamType : 'image/jpeg'
    const buffer = await res.arrayBuffer()

    return new NextResponse(buffer, {
      headers: {
        'Content-Type': contentType,
        // Belt and braces with the clamp above: even if a non-raster body slips
        // through, `inline` with a .jpg name keeps a top-level navigation from
        // being treated as a document.
        'Content-Disposition': 'inline; filename="thumbnail.jpg"',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, max-age=3600', // cache 1 hour
      },
    })
  } catch {
    return new NextResponse('Failed to proxy thumbnail', { status: 500 })
  }
}
