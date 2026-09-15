import crypto from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'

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

    // Batch-fetch sent_notifications for eligible members (task_digest type).
    // The query MUST be bounded by sent_at: the unique index leads with
    // event_id filtered `IS NULL`, so it cannot serve this predicate and the
    // scan grows without limit as history accumulates. We only ever compare
    // against "today" in each member's timezone, so a 48h window is ample
    // (it covers every timezone offset plus clock skew).
    const sentAtFloor = new Date(now.getTime() - 48 * 60 * 60 * 1000).toISOString()

    const { data: sentNotifications } = await admin
      .from('sent_notifications')
      .select('member_id, sent_at')
      .is('event_id', null)
      .in('member_id', eligibleMemberIds)
      .eq('notification_type', 'task_digest')
      .gte('sent_at', sentAtFloor)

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
    const completedTaskSet = new Set<string>()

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

    // Work out who actually has outstanding tasks before touching the network.
    const digests = toSend
      .map(({ memberId, todayStr }) => {
        const memberTaskIds = tasksByMember.get(memberId) ?? []
        const incompleteCount = memberTaskIds.filter(
          (id) => !completedTaskSet.has(`${id}:${todayStr}`)
        ).length
        return { memberId, incompleteCount }
      })
      .filter((d) => d.incompleteCount > 0)

    if (digests.length === 0) {
      return NextResponse.json({ sent: 0 })
    }

    // Hoisted out of the loop — this previously re-imported per member.
    const { sendToMember } = await import('@/lib/push')

    const receipts: { event_id: null; member_id: string; notification_type: string }[] = []

    for (let i = 0; i < digests.length; i += SEND_CONCURRENCY) {
      const chunk = digests.slice(i, i + SEND_CONCURRENCY)
      const results = await Promise.allSettled(
        chunk.map(({ memberId, incompleteCount }) =>
          sendToMember(memberId, {
            title: 'Daily Tasks',
            body: `You have ${incompleteCount} task(s) today`,
            url: '/tasks',
            tag: 'task-digest',
          })
        )
      )

      results.forEach((result, idx) => {
        const { memberId } = chunk[idx]
        if (result.status === 'fulfilled') {
          receipts.push({
            event_id: null,
            member_id: memberId,
            notification_type: 'task_digest',
          })
        } else {
          console.error(`Failed to send task digest to member ${memberId}:`, result.reason)
        }
      })
    }

    if (receipts.length > 0) {
      const { error: receiptError } = await admin.from('sent_notifications').insert(receipts)
      if (receiptError) {
        console.error('Failed to record task_digest receipts:', receiptError)
      }
      sentCount = receipts.length
    }

    return NextResponse.json({ sent: sentCount })
  } catch (err) {
    console.error('Task digest cron error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
