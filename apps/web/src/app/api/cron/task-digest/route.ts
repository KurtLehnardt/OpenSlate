import crypto from 'crypto'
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
  const expected = `Bearer ${cronSecret}`
  const isValid = authHeader && authHeader.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(authHeader), Buffer.from(expected))
  if (!isValid) {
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

    if (!prefsList || prefsList.length === 0) {
      return NextResponse.json({ sent: 0 })
    }

    // Collect all member_ids from preferences
    const allMemberIds = prefsList.map((p) => p.member_id)

    // Batch-fetch all members with their household_ids
    const { data: members } = await admin
      .from('members')
      .select('id, household_id')
      .in('id', allMemberIds)

    const memberMap = new Map<string, { id: string; household_id: string }>()
    for (const m of members ?? []) {
      memberMap.set(m.id, m)
    }

    // Batch-fetch all relevant household timezones
    const householdIds = [...new Set((members ?? []).map((m) => m.household_id))]
    const { data: households } = await admin
      .from('households')
      .select('id, timezone')
      .in('id', householdIds.length > 0 ? householdIds : ['__none__'])

    const householdTimezoneMap = new Map<string, string>()
    for (const hh of households ?? []) {
      householdTimezoneMap.set(hh.id, hh.timezone || 'America/Los_Angeles')
    }

    // Filter to members whose digest time window is now
    type EligibleMember = {
      memberId: string
      todayStr: string
    }
    const eligible: EligibleMember[] = []

    for (const pref of prefsList) {
      const member = memberMap.get(pref.member_id)
      if (!member) continue

      const timezone = householdTimezoneMap.get(member.household_id) ?? 'America/Los_Angeles'
      const tz = getTimeInTimezone(now, timezone)

      const digestTime = pref.task_digest_time // e.g. "08:00"
      const [digestH, digestM] = digestTime.split(':').map(Number)
      const digestMinutes = digestH * 60 + digestM
      const nowMinutes = tz.hours * 60 + tz.minutes
      const diff = nowMinutes - digestMinutes

      if (diff < 0 || diff >= 5) continue

      eligible.push({ memberId: pref.member_id, todayStr: tz.dateStr })
    }

    if (eligible.length === 0) {
      return NextResponse.json({ sent: 0 })
    }

    const eligibleMemberIds = eligible.map((e) => e.memberId)

    // Batch-fetch sent_notifications for eligible members (task_digest type, recent)
    // We need to check per-member per-date, so fetch all recent task_digest notifications
    const { data: sentNotifications } = await admin
      .from('sent_notifications')
      .select('member_id, sent_at')
      .is('event_id', null)
      .in('member_id', eligibleMemberIds)
      .eq('notification_type', 'task_digest')

    // Build a set of "memberId:dateStr" for already-sent digests
    const sentSet = new Set<string>()
    for (const sn of sentNotifications ?? []) {
      // Extract date from sent_at
      const sentDate = sn.sent_at ? sn.sent_at.substring(0, 10) : ''
      sentSet.add(`${sn.member_id}:${sentDate}`)
    }

    // Filter out already-sent members
    const toSend = eligible.filter((e) => !sentSet.has(`${e.memberId}:${e.todayStr}`))

    if (toSend.length === 0) {
      return NextResponse.json({ sent: 0 })
    }

    const toSendMemberIds = toSend.map((e) => e.memberId)

    // Batch-fetch all tasks assigned to eligible members
    const { data: tasks } = await admin
      .from('tasks')
      .select('id, assigned_member_id')
      .in('assigned_member_id', toSendMemberIds)

    // Group tasks by member
    const tasksByMember = new Map<string, string[]>()
    for (const t of tasks ?? []) {
      if (!t.assigned_member_id) continue
      const existing = tasksByMember.get(t.assigned_member_id) ?? []
      existing.push(t.id)
      tasksByMember.set(t.assigned_member_id, existing)
    }

    // Batch-fetch completions for all task ids across all eligible members
    const allTaskIds = (tasks ?? []).map((t) => t.id)
    let completedTaskSet = new Set<string>()

    if (allTaskIds.length > 0) {
      // We need completions from today — but "today" varies per member timezone.
      // Fetch all recent completions and filter per-member below.
      // Use the earliest todayStr among eligible members as the lower bound.
      const earliestDate = toSend.reduce((min, e) => e.todayStr < min ? e.todayStr : min, toSend[0].todayStr)

      const { data: completions } = await admin
        .from('task_completions')
        .select('task_id, completed_at')
        .in('task_id', allTaskIds)
        .gte('completed_at', `${earliestDate}T00:00:00`)

      // Build a set of "taskId:dateStr" for completed tasks
      for (const c of completions ?? []) {
        const completedDate = c.completed_at ? c.completed_at.substring(0, 10) : ''
        completedTaskSet.add(`${c.task_id}:${completedDate}`)
      }
    }

    // Send digests
    for (const { memberId, todayStr } of toSend) {
      const memberTaskIds = tasksByMember.get(memberId) ?? []
      if (memberTaskIds.length === 0) continue

      const incompleteCount = memberTaskIds.filter(
        (id) => !completedTaskSet.has(`${id}:${todayStr}`)
      ).length

      if (incompleteCount === 0) continue

      try {
        const { sendToMember } = await import('@/lib/push')
        await sendToMember(memberId, {
          title: 'Daily Tasks',
          body: `You have ${incompleteCount} task(s) today`,
          url: '/tasks',
          tag: 'task-digest',
        })

        await admin.from('sent_notifications').insert({
          event_id: null,
          member_id: memberId,
          notification_type: 'task_digest',
        })

        sentCount++
      } catch (err) {
        console.error(`Failed to send task digest to member ${memberId}:`, err)
      }
    }

    return NextResponse.json({ sent: sentCount })
  } catch (err) {
    console.error('Task digest cron error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
