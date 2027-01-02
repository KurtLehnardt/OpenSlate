import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { syncGoogleCalendar } from '@/lib/google-calendar'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Google Calendar push notification receiver.
 * Google sends a POST here whenever events change on a watched calendar.
 * We must always return 200 quickly — even on errors — so Google does not
 * retry excessively.
 */
export async function POST(request: NextRequest) {
  const channelId = request.headers.get('x-goog-channel-id')
  const resourceId = request.headers.get('x-goog-resource-id')
  const channelToken = request.headers.get('x-goog-channel-token')

  if (!channelId || !resourceId) {
    // Not a valid Google push notification
    return NextResponse.json({ ok: true }, { status: 200 })
  }

  // Verify the channel token against our stored secret
  const webhookSecret = process.env.GOOGLE_WEBHOOK_SECRET
  if (!webhookSecret || channelToken !== webhookSecret) {
    // Token mismatch — reject but still return 200 to stop retries
    console.warn('Webhook token mismatch for channel %s', JSON.stringify(channelId))
    return NextResponse.json({ ok: true }, { status: 200 })
  }

  const admin = createAdminClient()

  // Look up the synced calendar matching this push channel
  const { data: calendar, error } = await admin
    .from('synced_calendars')
    .select('*')
    .eq('push_channel_id', channelId)
    .eq('is_active', true)
    .single()

  if (error || !calendar) {
    // Unknown or inactive channel — acknowledge so Google stops notifying
    return NextResponse.json({ ok: true }, { status: 200 })
  }

  // Await the sync instead of fire-and-forget to keep the function alive
  try {
    await syncGoogleCalendar(calendar, admin)
  } catch (err) {
    console.error(`Webhook sync failed for calendar ${calendar.id}:`, err)
  }

  return NextResponse.json({ ok: true }, { status: 200 })
}
