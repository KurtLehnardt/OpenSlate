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

      // Get current time in household timezone
      const nowInTz = new Date(now.toLocaleString('en-US', { timeZone: timezone }))
      const currentTimeStr = nowInTz.toTimeString().slice(0, 5) // HH:MM

      // Check if current time matches task_digest_time within a 5-minute window
      const digestTime = pref.task_digest_time // e.g. "08:00"
      const [digestH, digestM] = digestTime.split(':').map(Number)
      const [nowH, nowM] = currentTimeStr.split(':').map(Number)
      const digestMinutes = digestH * 60 + digestM
      const nowMinutes = nowH * 60 + nowM
      const diff = nowMinutes - digestMinutes

      if (diff < 0 || diff >= 5) {
        continue
      }

      // Check if already sent today
      const todayStr = nowInTz.toISOString().slice(0, 10) // YYYY-MM-DD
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

      // Count incomplete tasks assigned to this member for today
      const { count, error: taskError } = await admin
        .from('tasks')
        .select('id', { count: 'exact', head: true })
        .eq('assigned_member_id', pref.member_id)

      if (taskError) {
        console.error('Failed to count tasks:', taskError)
        continue
      }

      // Filter out tasks that have been completed today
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
