import crypto from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  // Verify CRON_SECRET — always required
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) {
    return NextResponse.json({ error: 'CRON_SECRET not configured' }, { status: 500 })
  }
  const authHeader = request.headers.get('authorization')
  const expected = `Bearer ${cronSecret}`
  const isValid = authHeader && authHeader.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(authHeader), Buffer.from(expected))
  if (!isValid) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const admin = createAdminClient()
  let synced = 0
  let failed = 0

  try {
    // Find active calendars due for sync
    const { data: calendars, error: queryError } = await admin
      .from('synced_calendars')
      .select('*')
      .eq('is_active', true)
      .or(
        'last_synced_at.is.null,' +
        'last_synced_at.lt.' + new Date(Date.now() - 1).toISOString()
      )

    if (queryError) {
      console.error('Failed to query synced_calendars:', queryError)
      return NextResponse.json({ error: 'Failed to query synced_calendars' }, { status: 500 })
    }

    // Filter in JS: last_synced_at + sync_interval_minutes < now
    const now = Date.now()
    const due = (calendars ?? []).filter((cal) => {
      if (!cal.last_synced_at) return true
      const lastSynced = new Date(cal.last_synced_at).getTime()
      const intervalMs = (cal.sync_interval_minutes ?? 15) * 60 * 1000
      return lastSynced + intervalMs < now
    })

    for (const cal of due) {
      try {
        if (cal.provider === 'google') {
          const { syncGoogleCalendar } = await import('@/lib/google-calendar')
          await syncGoogleCalendar(cal, admin)
        } else if (cal.provider === 'outlook') {
          const { syncOutlookCalendar } = await import('@/lib/outlook-calendar')
          await syncOutlookCalendar(cal, admin)
        } else if (cal.provider === 'ics') {
          const { syncICSCalendar } = await import('@/lib/ics-sync')
          await syncICSCalendar(cal, admin)
        } else {
          console.warn(`Unknown provider "${cal.provider}" for calendar ${cal.id}, skipping`)
          continue
        }
        synced++
      } catch (err) {
        console.error(`Failed to sync calendar ${cal.id} (${cal.provider}):`, err)
        failed++
      }
    }

    // --- Push channel renewal ---
    // Renew channels expiring within the next 24 hours
    let renewed = 0
    let renewFailed = 0
    try {
      const oneDayFromNow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
      const { data: expiring } = await admin
        .from('synced_calendars')
        .select('*')
        .eq('is_active', true)
        .eq('provider', 'google')
        .not('push_channel_id', 'is', null)
        .lt('push_channel_expiry', oneDayFromNow)

      if (expiring && expiring.length > 0) {
        const { renewPushChannel } = await import('@/lib/google-calendar')
        for (const cal of expiring) {
          try {
            await renewPushChannel(cal, admin)
            renewed++
          } catch (err) {
            console.error(`Failed to renew push channel for calendar ${cal.id}:`, err)
            renewFailed++
          }
        }
      }
    } catch (err) {
      console.error('Push channel renewal query failed:', err)
    }

    return NextResponse.json({ synced, failed, renewed, renewFailed })
  } catch (err) {
    console.error('Cron calendar-sync error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
