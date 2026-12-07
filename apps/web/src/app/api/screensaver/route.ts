import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getScreensaverPhotos } from '@/app/(dashboard)/photos/actions'

/**
 * Polling endpoint for a display that stays open for days.
 *
 * This is a GET route rather than a server action on purpose: server action
 * ids change with every deployment, and a page loaded before a redeploy that
 * calls one gets `UnrecognizedActionError` for the rest of its life. A route
 * path is stable, so the display keeps refreshing across deployments.
 *
 *   GET /api/screensaver?householdId=<id>[&photos=1]
 *
 * Settings are read with the caller's own client (row-level security limits
 * households to the caller's memberships) and only the four screensaver keys
 * are returned. Photos go through getScreensaverPhotos, which performs its own
 * membership check.
 */
export async function GET(request: NextRequest) {
  const householdId = request.nextUrl.searchParams.get('householdId')
  if (!householdId) {
    return NextResponse.json({ error: 'householdId is required' }, { status: 400 })
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  }

  const { data, error } = await supabase
    .from('households')
    .select('settings')
    .eq('id', householdId)
    .single()

  if (error || !data) {
    return NextResponse.json({ error: error?.message ?? 'Household not found' }, { status: 404 })
  }

  const raw =
    data.settings && typeof data.settings === 'object' && !Array.isArray(data.settings)
      ? (data.settings as Record<string, unknown>)
      : {}

  const body: Record<string, unknown> = {
    settings: {
      screensaver_idle_timeout: raw.screensaver_idle_timeout,
      screensaver_cycle_interval: raw.screensaver_cycle_interval,
      screensaver_transition: raw.screensaver_transition,
      screensaver_photo_order: raw.screensaver_photo_order,
    },
  }

  if (request.nextUrl.searchParams.get('photos') === '1') {
    const result = await getScreensaverPhotos(householdId)
    // Settings are still useful when photos fail, so report the failure in the body.
    if ('error' in result && result.error) body.photosError = result.error
    else body.photos = result.photos
  }

  return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } })
}
