import crypto from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  isReminderDue,
  minutesUntilStart,
  shouldRecordReminderReceipt,
  REMINDER_QUERY_HORIZON_MINUTES,
} from '@/lib/reminder-window'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Max concurrent push sends per batch. */
const SEND_CONCURRENCY = 20

function getTimeInTimezone(date: Date, timeZone: string): { hours: number; minutes: number; dateStr: string } {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  const parts = formatter.formatToParts(date)
  const get = (type: string) => parts.find(p => p.type === type)?.value || '0'
  return {
    hours: parseInt(get('hour')),
    minutes: parseInt(get('minute')),
    dateStr: `${get('year')}-${get('month')}-${get('day')}`,
  }
}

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
  const now = new Date()
  let sentCount = 0

  try {
    // Find events with reminder_minutes set that start soon enough for their
    // reminder window to be open: the largest reminder (60 minutes) plus the
    // early margin. See lib/reminder-window.ts.
    const horizon = new Date(now.getTime() + REMINDER_QUERY_HORIZON_MINUTES * 60 * 1000)

    const { data: events, error: eventsError } = await admin
      .from('events')
      .select('id, title, start_time, reminder_minutes, member_id, household_id')
      .not('reminder_minutes', 'is', null)
      .gt('start_time', now.toISOString())
      .lte('start_time', horizon.toISOString())

    if (eventsError) {
      console.error('Failed to query events:', eventsError)
      return NextResponse.json({ error: 'Failed to query events' }, { status: 500 })
    }

    if (!events || events.length === 0) {
      return NextResponse.json({ sent: 0 })
    }

    // Filter events to only those whose reminder window is open. The window
    // opens one cadence plus grace before the stated reminder time, so the
    // first run in it is never late, and closes at the event start. Later runs
    // are retries; sent_notifications stops them from sending twice. See
    // lib/reminder-window.ts.
    const activeEvents = events.filter((event) =>
      isReminderDue(new Date(event.start_time), event.reminder_minutes!, now)
    )

    if (activeEvents.length === 0) {
      return NextResponse.json({ sent: 0 })
    }

    // Collect unique household_ids and member_ids
    const householdIds = [...new Set(activeEvents.map((e) => e.household_id))]
    const assignedMemberIds = activeEvents
      .filter((e) => e.member_id)
      .map((e) => e.member_id!)
    const householdOnlyEvents = activeEvents.filter((e) => !e.member_id)
    const householdIdsNeedingMembers = [...new Set(householdOnlyEvents.map((e) => e.household_id))]
    const eventIds = activeEvents.map((e) => e.id)

    // Batch-fetch household timezones
    const { data: households } = await admin
      .from('households')
      .select('id, timezone')
      .in('id', householdIds)

    const householdTimezoneMap = new Map<string, string>()
    for (const hh of households ?? []) {
      householdTimezoneMap.set(hh.id, hh.timezone || 'America/Los_Angeles')
    }

    // Batch-fetch all members for households that need all-member notifications
    let householdMembersMap = new Map<string, string[]>()
    if (householdIdsNeedingMembers.length > 0) {
      const { data: members } = await admin
        .from('members')
        .select('id, household_id')
        .in('household_id', householdIdsNeedingMembers)

      for (const m of members ?? []) {
        const existing = householdMembersMap.get(m.household_id) ?? []
        existing.push(m.id)
        householdMembersMap.set(m.household_id, existing)
      }
    }

    // Build full list of (event, memberId) pairs to process
    const pairs: { event: typeof activeEvents[number]; memberId: string }[] = []
    for (const event of activeEvents) {
      if (event.member_id) {
        pairs.push({ event, memberId: event.member_id })
      } else {
        const memberIds = householdMembersMap.get(event.household_id) ?? []
        for (const mid of memberIds) {
          pairs.push({ event, memberId: mid })
        }
      }
    }

    if (pairs.length === 0) {
      return NextResponse.json({ sent: 0 })
    }

    // Collect all unique member_ids from pairs
    const allMemberIds = [...new Set(pairs.map((p) => p.memberId))]

    // Batch-fetch sent_notifications for relevant event_ids
    const { data: sentNotifications } = await admin
      .from('sent_notifications')
      .select('event_id, member_id')
      .in('event_id', eventIds)
      .eq('notification_type', 'event_reminder')

    const sentSet = new Set(
      (sentNotifications ?? []).map((sn) => `${sn.event_id}:${sn.member_id}`)
    )

    // Batch-fetch notification_preferences for all relevant members
    const { data: allPrefs } = await admin
      .from('notification_preferences')
      .select('member_id, event_reminders, quiet_hours_start, quiet_hours_end')
      .in('member_id', allMemberIds)

    const prefsMap = new Map<string, {
      event_reminders: boolean | null
      quiet_hours_start: string | null
      quiet_hours_end: string | null
    }>()
    for (const p of allPrefs ?? []) {
      prefsMap.set(p.member_id, p)
    }

    // Decide who should actually be notified before touching the network, so
    // the send phase is a single parallel batch rather than a serial walk.
    const toSend = pairs.filter(({ event, memberId }) => {
      // Already sent
      if (sentSet.has(`${event.id}:${memberId}`)) return false

      // Member notification preferences
      const prefs = prefsMap.get(memberId)
      if (prefs && prefs.event_reminders === false) return false

      // Quiet hours (using household timezone)
      if (prefs?.quiet_hours_start && prefs?.quiet_hours_end) {
        const timezone = householdTimezoneMap.get(event.household_id) ?? 'America/Los_Angeles'
        const tz = getTimeInTimezone(now, timezone)
        const nowTimeStr = `${String(tz.hours).padStart(2, '0')}:${String(tz.minutes).padStart(2, '0')}`
        const qStart = prefs.quiet_hours_start
        const qEnd = prefs.quiet_hours_end

        if (qStart <= qEnd) {
          if (nowTimeStr >= qStart && nowTimeStr < qEnd) return false
        } else {
          if (nowTimeStr >= qStart || nowTimeStr < qEnd) return false
        }
      }

      return true
    })

    if (toSend.length === 0) {
      return NextResponse.json({ sent: 0 })
    }

    // Hoisted out of the loop: this ran once per notification, inside the
    // serial send path.
    const { sendToMember } = await import('@/lib/push')

    // Chunked so a large fan-out cannot open unbounded sockets at once.
    const receipts: { event_id: string; member_id: string; notification_type: string }[] = []

    for (let i = 0; i < toSend.length; i += SEND_CONCURRENCY) {
      const chunk = toSend.slice(i, i + SEND_CONCURRENCY)
      const results = await Promise.allSettled(
        chunk.map(({ event, memberId }) => {
          // The actual time left, not reminder_minutes: a reminder can go out
          // a few minutes before its stated time.
          const minutesLeft = minutesUntilStart(new Date(event.start_time), now)
          return sendToMember(memberId, {
            title: 'Upcoming Event',
            body: `${event.title} in ${minutesLeft} minute${minutesLeft === 1 ? '' : 's'}`,
            url: '/calendar',
            tag: `event-${event.id}`,
          })
        })
      )

      results.forEach((result, idx) => {
        const { event, memberId } = chunk[idx]
        // A receipt only for a push that actually went out (or had nowhere to
        // go). A failed send writes nothing, so the reminder stays eligible
        // and the next run retries it until the event starts.
        if (result.status === 'fulfilled' && shouldRecordReminderReceipt(result.value)) {
          receipts.push({
            event_id: event.id,
            member_id: memberId,
            notification_type: 'event_reminder',
          })
        } else {
          console.error(
            `Failed to send reminder for event ${event.id} to member ${memberId}; ` +
              'will retry on the next run:',
            result.status === 'rejected' ? result.reason : result.value
          )
        }
      })
    }

    // One insert instead of one per notification.
    if (receipts.length > 0) {
      const { error: receiptError } = await admin.from('sent_notifications').insert(receipts)
      if (receiptError) {
        // The pushes already went out. Log loudly: without receipts the next
        // run will re-send them.
        console.error('Failed to record sent_notifications receipts:', receiptError)
      }
      sentCount = receipts.length
    }

    return NextResponse.json({ sent: sentCount })
  } catch (err) {
    console.error('Cron notifications error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
