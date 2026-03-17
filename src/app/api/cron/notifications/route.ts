import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  // Verify CRON_SECRET (skip in development if not set)
  const cronSecret = process.env.CRON_SECRET
  if (cronSecret) {
    const auth = request.headers.get('authorization')
    if (auth !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
  }

  const admin = createAdminClient()
  const now = new Date()
  let sentCount = 0

  try {
    // Find events starting in the next 60 minutes that have reminder_minutes set
    const sixtyMinutesFromNow = new Date(now.getTime() + 60 * 60 * 1000)

    const { data: events, error: eventsError } = await admin
      .from('events')
      .select('id, title, start_time, reminder_minutes, member_id, household_id')
      .not('reminder_minutes', 'is', null)
      .gt('start_time', now.toISOString())
      .lte('start_time', sixtyMinutesFromNow.toISOString())

    if (eventsError) {
      console.error('Failed to query events:', eventsError)
      return NextResponse.json({ error: 'Failed to query events' }, { status: 500 })
    }

    for (const event of events ?? []) {
      const startTime = new Date(event.start_time)
      const reminderTime = new Date(startTime.getTime() - event.reminder_minutes! * 60 * 1000)

      // Check if it's time to send: reminderTime <= now AND startTime > now
      if (reminderTime > now || startTime <= now) {
        continue
      }

      // Determine which members to notify
      let memberIds: string[] = []

      if (event.member_id) {
        memberIds = [event.member_id]
      } else {
        // Notify all household members
        const { data: members } = await admin
          .from('members')
          .select('id')
          .eq('household_id', event.household_id)

        memberIds = (members ?? []).map((m) => m.id)
      }

      for (const memberId of memberIds) {
        // Check if already sent
        const { data: alreadySent } = await admin
          .from('sent_notifications')
          .select('id')
          .eq('event_id', event.id)
          .eq('member_id', memberId)
          .eq('notification_type', 'event_reminder')
          .limit(1)

        if (alreadySent && alreadySent.length > 0) {
          continue
        }

        // Check member notification preferences
        const { data: prefs } = await admin
          .from('notification_preferences')
          .select('event_reminders, quiet_hours_start, quiet_hours_end')
          .eq('member_id', memberId)
          .single()

        if (prefs && !prefs.event_reminders) {
          continue
        }

        // Check quiet hours
        if (prefs?.quiet_hours_start && prefs?.quiet_hours_end) {
          const nowTimeStr = now.toTimeString().slice(0, 5) // HH:MM
          const qStart = prefs.quiet_hours_start
          const qEnd = prefs.quiet_hours_end

          if (qStart <= qEnd) {
            // Same-day quiet hours (e.g. 22:00 - 06:00 would be qStart > qEnd)
            if (nowTimeStr >= qStart && nowTimeStr < qEnd) continue
          } else {
            // Overnight quiet hours
            if (nowTimeStr >= qStart || nowTimeStr < qEnd) continue
          }
        }

        // Send the notification
        try {
          const { sendToMember } = await import('@/lib/push')
          await sendToMember(memberId, {
            title: 'Upcoming Event',
            body: `${event.title} in ${event.reminder_minutes} minutes`,
            url: '/calendar',
            tag: `event-${event.id}`,
          })

          // Record sent notification
          await admin.from('sent_notifications').insert({
            event_id: event.id,
            member_id: memberId,
            notification_type: 'event_reminder',
          })

          sentCount++
        } catch (err) {
          console.error(`Failed to send reminder for event ${event.id} to member ${memberId}:`, err)
        }
      }
    }

    return NextResponse.json({ sent: sentCount })
  } catch (err) {
    console.error('Cron notifications error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
