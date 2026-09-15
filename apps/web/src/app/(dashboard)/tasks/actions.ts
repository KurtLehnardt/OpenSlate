'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { assertParentalUnlocked } from '@/lib/parental-lock'

export async function getTasks(householdId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated', tasks: [] }
  }

  const admin = createAdminClient()

  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household', tasks: [] }
  }

  const { data: tasks, error } = await admin
    .from('tasks')
    .select('*, assigned_member:members!tasks_assigned_member_id_fkey(id, name, color), task_members(member_id, member:members!member_id(id, name, color))')
    .eq('household_id', householdId)
    .order('category', { ascending: true })
    .order('title', { ascending: true })

  if (error) {
    // Fallback: try without the foreign key hint
    const { data: tasksPlain, error: error2 } = await admin
      .from('tasks')
      .select('*, task_members(member_id, member:members!member_id(id, name, color))')
      .eq('household_id', householdId)
      .order('category', { ascending: true })
      .order('title', { ascending: true })

    if (error2) {
      // Final fallback without task_members join
      const { data: tasksBasic, error: error3 } = await admin
        .from('tasks')
        .select('*')
        .eq('household_id', householdId)
        .order('category', { ascending: true })
        .order('title', { ascending: true })

      if (error3) {
        return { error: error3.message, tasks: [] }
      }

      const { data: members } = await admin
        .from('members')
        .select('id, name, color')
        .eq('household_id', householdId)

      const memberMap = new Map((members ?? []).map((m) => [m.id, m]))
      const enriched = (tasksBasic ?? []).map((t) => ({
        ...t,
        assigned_member: t.assigned_member_id ? memberMap.get(t.assigned_member_id) ?? null : null,
        task_members: [],
      }))

      return { tasks: enriched }
    }

    // Manually attach assigned_member info from task_members or assigned_member_id
    const { data: members } = await admin
      .from('members')
      .select('id, name, color')
      .eq('household_id', householdId)

    const memberMap = new Map((members ?? []).map((m) => [m.id, m]))
    const enriched = (tasksPlain ?? []).map((t: Record<string, unknown>) => ({
      ...t,
      assigned_member: (t as { assigned_member_id?: string }).assigned_member_id ? memberMap.get((t as { assigned_member_id: string }).assigned_member_id) ?? null : null,
    }))

    return { tasks: enriched }
  }

  return { tasks: tasks ?? [] }
}

export async function createTask(formData: FormData) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const householdId = formData.get('householdId') as string
  const title = formData.get('title') as string
  const description = formData.get('description') as string | null
  const category = formData.get('category') as string | null
  const assignedMemberId = formData.get('assigned_member_id') as string | null
  const assignedMemberIdsRaw = formData.get('assigned_member_ids') as string | null
  const assignedMemberIds: string[] = assignedMemberIdsRaw ? JSON.parse(assignedMemberIdsRaw) : []
  const recurrence = formData.get('recurrence') as string | null
  const starValue = parseInt(formData.get('star_value') as string) || 1

  if (!title?.trim()) {
    return { error: 'Title is required' }
  }

  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  // PARENTAL LOCK. Enforced here, in the server action, because this is the
  // only place it cannot be stepped over: the client provider's `withPinCheck`
  // decides what gets rendered, not what the database accepts. Returns an error
  // when the household has a PIN set and this session holds no valid unlock
  // cookie, and falls through after one indexed lookup when no PIN is set.
  const locked = await assertParentalUnlocked(householdId, user.id)
  if (locked) return locked

  const { data: task, error } = await admin
    .from('tasks')
    .insert({
      household_id: householdId,
      title: title.trim(),
      description: description?.trim() || null,
      category: category || null,
      assigned_member_id: assignedMemberId && assignedMemberId !== 'unassigned' ? assignedMemberId : null,
      recurrence: recurrence && recurrence !== 'none' ? recurrence : null,
      star_value: starValue,
    })
    .select()
    .single()

  if (error) {
    return { error: error.message }
  }

  // Insert into task_members junction table for multi-member assignment
  if (task && assignedMemberIds.length > 0) {
    const taskMemberRows = assignedMemberIds.map((mid: string) => ({
      task_id: task.id,
      member_id: mid,
    }))
    await admin.from('task_members').insert(taskMemberRows)
  }

  revalidatePath('/tasks')
  return { success: true, task }
}

export async function updateTask(formData: FormData) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const taskId = formData.get('taskId') as string
  const title = formData.get('title') as string
  const description = formData.get('description') as string | null
  const category = formData.get('category') as string | null
  const assignedMemberId = formData.get('assigned_member_id') as string | null
  const assignedMemberIdsRaw = formData.get('assigned_member_ids') as string | null
  const assignedMemberIds: string[] = assignedMemberIdsRaw ? JSON.parse(assignedMemberIdsRaw) : []
  const recurrence = formData.get('recurrence') as string | null
  const starValue = parseInt(formData.get('star_value') as string) || 1

  if (!title?.trim()) {
    return { error: 'Title is required' }
  }

  const { data: existingTask } = await admin
    .from('tasks')
    .select('household_id')
    .eq('id', taskId)
    .single()

  if (!existingTask) {
    return { error: 'Task not found' }
  }

  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', existingTask.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  // PARENTAL LOCK. Enforced here, in the server action, because this is the
  // only place it cannot be stepped over: the client provider's `withPinCheck`
  // decides what gets rendered, not what the database accepts. Returns an error
  // when the household has a PIN set and this session holds no valid unlock
  // cookie, and falls through after one indexed lookup when no PIN is set.
  const locked = await assertParentalUnlocked(existingTask.household_id, user.id)
  if (locked) return locked

  const { data: task, error } = await admin
    .from('tasks')
    .update({
      title: title.trim(),
      description: description?.trim() || null,
      category: category || null,
      assigned_member_id: assignedMemberId && assignedMemberId !== 'unassigned' ? assignedMemberId : null,
      recurrence: recurrence && recurrence !== 'none' ? recurrence : null,
      star_value: starValue,
    })
    .eq('id', taskId)
    .select()
    .single()

  if (error) {
    return { error: error.message }
  }

  // Sync task_members junction table: delete old, insert new
  if (task) {
    await admin.from('task_members').delete().eq('task_id', taskId)
    if (assignedMemberIds.length > 0) {
      const taskMemberRows = assignedMemberIds.map((mid: string) => ({
        task_id: taskId,
        member_id: mid,
      }))
      await admin.from('task_members').insert(taskMemberRows)
    }
  }

  revalidatePath('/tasks')
  return { success: true, task }
}

export async function deleteTask(taskId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const { data: existingTask } = await admin
    .from('tasks')
    .select('household_id')
    .eq('id', taskId)
    .single()

  if (!existingTask) {
    return { error: 'Task not found' }
  }

  // Check caller is admin
  const { data: callerMember } = await admin
    .from('members')
    .select('id, role')
    .eq('household_id', existingTask.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  if (callerMember.role !== 'admin') {
    return { error: 'Only admins can delete tasks' }
  }

  // PARENTAL LOCK. Enforced here, in the server action, because this is the
  // only place it cannot be stepped over: the client provider's `withPinCheck`
  // decides what gets rendered, not what the database accepts. Returns an error
  // when the household has a PIN set and this session holds no valid unlock
  // cookie, and falls through after one indexed lookup when no PIN is set.
  const locked = await assertParentalUnlocked(existingTask.household_id, user.id)
  if (locked) return locked

  // task_completions FK has ON DELETE CASCADE — no manual delete needed
  const { error } = await admin.from('tasks').delete().eq('id', taskId)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/tasks')
  return { success: true }
}

export async function completeTask(taskId: string, memberId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  // Get the task to find its star_value and recurrence
  const { data: task } = await admin
    .from('tasks')
    .select('star_value, household_id, recurrence')
    .eq('id', taskId)
    .single()

  if (!task) {
    return { error: 'Task not found' }
  }

  // Check if already completed (prevent duplicate stars)
  const now = new Date()
  let duplicateQuery = admin
    .from('task_completions')
    .select('id')
    .eq('task_id', taskId)
    .eq('member_id', memberId)

  if (!task.recurrence || task.recurrence === 'none') {
    // Non-recurring: any completion at all means it's done
    const { data: existing } = await duplicateQuery.limit(1).single()
    if (existing) {
      return { error: 'Task already completed' }
    }
  } else {
    // Recurring: check if completed in the current cycle
    let cycleStart: Date
    if (task.recurrence === 'daily') {
      cycleStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    } else if (task.recurrence === 'weekdays') {
      // Current day start (weekday tasks reset daily)
      cycleStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    } else if (task.recurrence === 'weekly') {
      // Start of current week (Sunday)
      const dayOfWeek = now.getDay()
      cycleStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOfWeek)
    } else {
      // Monthly or unknown: start of current month
      cycleStart = new Date(now.getFullYear(), now.getMonth(), 1)
    }

    const { data: existingInCycle } = await duplicateQuery
      .gte('completed_at', cycleStart.toISOString())
      .limit(1)
      .single()

    if (existingInCycle) {
      return { error: 'Task already completed this cycle' }
    }
  }

  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', task.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  // Verify the supplied memberId belongs to the same household as the task
  const { data: targetMember } = await admin
    .from('members')
    .select('id')
    .eq('id', memberId)
    .eq('household_id', task.household_id)
    .single()

  if (!targetMember) {
    return { error: 'Invalid member for this household' }
  }

  const { data: completion, error } = await admin
    .from('task_completions')
    .insert({
      task_id: taskId,
      member_id: memberId,
      stars_earned: task.star_value,
    })
    .select()
    .single()

  if (error) {
    return { error: error.message }
  }

  // Don't revalidatePath here — the client manages its own state via
  // optimistic updates + refreshData(). revalidatePath would re-render
  // the server component, resetting all client state including the
  // optimistic completion, causing the checkbox to flash back to unchecked.
  return { success: true, completion }
}

export async function uncompleteTask(completionId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  // Fetch completion to get task_id, then verify household membership
  const { data: completion } = await admin
    .from('task_completions')
    .select('id, task_id')
    .eq('id', completionId)
    .single()

  if (!completion) {
    return { error: 'Completion not found' }
  }

  const { data: task } = await admin
    .from('tasks')
    .select('household_id')
    .eq('id', completion.task_id)
    .single()

  if (!task) {
    return { error: 'Task not found' }
  }

  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', task.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  const { error } = await admin
    .from('task_completions')
    .delete()
    .eq('id', completionId)

  if (error) {
    return { error: error.message }
  }

  // Don't revalidatePath — client manages state via optimistic updates
  return { success: true }
}

function getTimezoneOffsetMs(date: Date, timezone: string): number {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23',
  })
  const parts = formatter.formatToParts(date)
  const get = (type: string) => parts.find(p => p.type === type)?.value || '0'
  const localStr = `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}`
  const localMs = new Date(localStr + 'Z').getTime()
  return date.getTime() - localMs
}

export async function getCompletions(householdId: string, date: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated', completions: [] }
  }

  const admin = createAdminClient()

  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household', completions: [] }
  }

  // Look up the household's timezone to compute correct UTC day boundaries
  const { data: household } = await admin
    .from('households')
    .select('timezone')
    .eq('id', householdId)
    .single()

  const timezone = household?.timezone || 'America/New_York'

  // Compute UTC boundaries for the local day using Intl.DateTimeFormat parts
  // extraction (reliable across all runtimes, unlike toLocaleString → new Date).
  const offsetMs = getTimezoneOffsetMs(new Date(`${date}T12:00:00Z`), timezone)
  const startUtc = new Date(new Date(`${date}T00:00:00Z`).getTime() - offsetMs)
  const endUtc = new Date(new Date(`${date}T23:59:59.999Z`).getTime() - offsetMs)

  const startOfDay = startUtc.toISOString()
  const endOfDay = endUtc.toISOString()

  const { data: completions, error } = await admin
    .from('task_completions')
    .select('*, tasks!inner(household_id)')
    .eq('tasks.household_id', householdId)
    .gte('completed_at', startOfDay)
    .lte('completed_at', endOfDay)

  if (error) {
    return { error: error.message, completions: [] }
  }

  return { completions: completions ?? [] }
}

export async function resetDailyTasks() {
  // Utility: identifies tasks that should reset based on recurrence
  // Daily tasks reset every day
  // Weekday tasks reset Mon-Fri
  // Weekly tasks reset once per week
  const now = new Date()
  const dayOfWeek = now.getDay() // 0=Sun, 6=Sat
  const isWeekday = dayOfWeek >= 1 && dayOfWeek <= 5

  return {
    shouldResetDaily: true,
    shouldResetWeekdays: isWeekday,
    shouldResetWeekly: dayOfWeek === 1, // Reset weekly tasks on Monday
  }
}
