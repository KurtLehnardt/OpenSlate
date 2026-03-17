import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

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
  if (authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const admin = createAdminClient()
  const now = new Date()
  let sentCount = 0

  try {
    // Query all notification preferences where task_digest is enabled
    const { data: prefsList, error: prefsError } = await admin
      .from('notification_preferences')
      .select('member_id, task_digest_time')
      .eq('task_digest', true)

    if (prefsError) {
      console.error('Failed to query notification preferences:', prefsError)
      return NextResponse.json({ error: 'Failed to query preferences' }, { status: 500 })
    }

    for (const pref of prefsList ?? []) {
      // Get the member's household timezone
      const { data: member } = await admin
        .from('members')
        .select('id, household_id')
        .eq('id', pref.member_id)
        .single()

      if (!member) continue

      const { data: household } = await admin
        .from('households')
        .select('timezone')
        .eq('id', member.household_id)
        .single()

      const timezone = household?.timezone || 'America/Los_Angeles'

      // Get current time in household timezone using reliable Intl.DateTimeFormat
      const tz = getTimeInTimezone(now, timezone)

      // Check if current time matches task_digest_time within a 5-minute window
      const digestTime = pref.task_digest_time // e.g. "08:00"
      const [digestH, digestM] = digestTime.split(':').map(Number)
      const digestMinutes = digestH * 60 + digestM
      const nowMinutes = tz.hours * 60 + tz.minutes
      const diff = nowMinutes - digestMinutes

      if (diff < 0 || diff >= 5) {
        continue
      }

      // Check if already sent today using the timezone-correct date string
      const todayStr = tz.dateStr
      const { data: alreadySent } = await admin
        .from('sent_notifications')
        .select('id')
        .is('event_id', null)
        .eq('member_id', pref.member_id)
        .eq('notification_type', 'task_digest')
        .gte('sent_at', `${todayStr}T00:00:00`)
        .lt('sent_at', `${todayStr}T23:59:59`)
        .limit(1)

      if (alreadySent && alreadySent.length > 0) {
        continue
      }

      // Get tasks assigned to this member and filter out completed ones
      const { data: tasks } = await admin
        .from('tasks')
        .select('id')
        .eq('assigned_member_id', pref.member_id)

      if (!tasks || tasks.length === 0) continue

      const taskIds = tasks.map((t) => t.id)

      const { data: completions } = await admin
        .from('task_completions')
        .select('task_id')
        .in('task_id', taskIds)
        .gte('completed_at', `${todayStr}T00:00:00`)

      const completedTaskIds = new Set((completions ?? []).map((c) => c.task_id))
      const incompleteCount = taskIds.filter((id) => !completedTaskIds.has(id)).length

      if (incompleteCount === 0) continue

      // Send the digest notification
      try {
        const { sendToMember } = await import('@/lib/push')
        await sendToMember(pref.member_id, {
          title: 'Daily Tasks',
          body: `You have ${incompleteCount} task(s) today`,
          url: '/tasks',
          tag: 'task-digest',
        })

        await admin.from('sent_notifications').insert({
          event_id: null,
          member_id: pref.member_id,
          notification_type: 'task_digest',
        })

        sentCount++
      } catch (err) {
        console.error(`Failed to send task digest to member ${pref.member_id}:`, err)
      }
    }

    return NextResponse.json({ sent: sentCount })
  } catch (err) {
    console.error('Task digest cron error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
