import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { redirect } from 'next/navigation'
import { TasksView } from '@/components/tasks/tasks-view'

export default async function TasksPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const admin = createAdminClient()

  const { data: member } = await admin
    .from('members')
    .select('*')
    .eq('user_id', user.id)
    .limit(1)
    .single()

  if (!member) redirect('/household/create')

  // Fetch tasks for household
  const { data: tasks } = await admin
    .from('tasks')
    .select('*')
    .eq('household_id', member.household_id)
    .order('category', { ascending: true })
    .order('title', { ascending: true })

  // Fetch members for enrichment
  const { data: members } = await admin
    .from('members')
    .select('id, name, color')
    .eq('household_id', member.household_id)

  const memberMap = new Map((members ?? []).map((m) => [m.id, m]))
  const enrichedTasks = (tasks ?? []).map((t) => ({
    ...t,
    assigned_member: t.assigned_member_id ? memberMap.get(t.assigned_member_id) ?? null : null,
  }))

  // Fetch today's completions
  const today = new Date().toISOString().slice(0, 10)
  const startOfDay = `${today}T00:00:00.000Z`
  const endOfDay = `${today}T23:59:59.999Z`

  const { data: allCompletions } = await admin
    .from('task_completions')
    .select('*')
    .gte('completed_at', startOfDay)
    .lte('completed_at', endOfDay)

  const taskIds = new Set((tasks ?? []).map((t) => t.id))
  const completions = (allCompletions ?? []).filter((c) => taskIds.has(c.task_id))

  return <TasksView initialTasks={enrichedTasks} initialCompletions={completions} />
}
