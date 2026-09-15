import crypto from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** How many calendars to sync at once. Each sync is ~6 upstream round trips. */
const SYNC_CONCURRENCY = 8

export async function GET(request: NextRequest) {
  // Verify CRON_SECRET — always required
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) {
    return NextResponse.json({ error: 'CRON_SECRET not configured' }, { status: 500 })
  }
  const authHeader = request.headers.get('authorization')
  // Compare BYTE lengths, not string lengths: `String.length` counts UTF-16
  // code units, so a multibyte header would pass the guard and then make
  // timingSafeEqual throw a RangeError outside the try block below.
  const expectedBuf = Buffer.from(`Bearer ${cronSecret}`)
  const authBuf = authHeader ? Buffer.from(authHeader) : null
  const isValid =
    authBuf !== null &&
    authBuf.length === expectedBuf.length &&
    crypto.timingSafeEqual(authBuf, expectedBuf)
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

    // Hoist the provider modules out of the loop. Previously each iteration
    // re-entered `await import(...)`; the module cache makes repeat calls cheap
    // but they still serialise a microtask per calendar for no reason.
    const [{ syncGoogleCalendar }, { syncOutlookCalendar }, { syncICSCalendar }] =
      await Promise.all([
        import('@/lib/google-calendar'),
        import('@/lib/outlook-calendar'),
        import('@/lib/ics-sync'),
      ])

    async function syncOne(cal: (typeof due)[number]): Promise<'synced' | 'failed' | 'skipped'> {
      try {
        if (cal.provider === 'google') {
          await syncGoogleCalendar(cal, admin)
        } else if (cal.provider === 'outlook') {
          await syncOutlookCalendar(cal, admin)
        } else if (cal.provider === 'ics') {
          await syncICSCalendar(cal, admin)
        } else {
          console.warn(`Unknown provider "${cal.provider}" for calendar ${cal.id}, skipping`)
          return 'skipped'
        }
        return 'synced'
      } catch (err) {
        console.error(`Failed to sync calendar ${cal.id} (${cal.provider}):`, err)
        return 'failed'
      }
    }

    // Each sync is ~6 upstream round trips. Run them serially and 50 calendars
    // becomes ~300 sequential operations — a guaranteed function timeout.
    // Chunked concurrency bounds wall time without stampeding the providers.
    for (let i = 0; i < due.length; i += SYNC_CONCURRENCY) {
      const results = await Promise.all(
        due.slice(i, i + SYNC_CONCURRENCY).map(syncOne)
      )
      for (const r of results) {
        if (r === 'synced') synced++
        else if (r === 'failed') failed++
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
        for (let i = 0; i < expiring.length; i += SYNC_CONCURRENCY) {
          const results = await Promise.allSettled(
            expiring
              .slice(i, i + SYNC_CONCURRENCY)
              .map((cal) => renewPushChannel(cal, admin).then(() => cal.id))
          )
          for (const r of results) {
            if (r.status === 'fulfilled') {
              renewed++
            } else {
              console.error('Failed to renew push channel:', r.reason)
              renewFailed++
            }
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
