import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { redirect } from 'next/navigation'
import { TasksView } from '@/components/tasks/tasks-view'
import { isE2ETestMode } from '@/lib/e2e-helpers'

export default async function TasksPage() {
  if (isE2ETestMode()) {
    return <TasksView initialTasks={[]} initialCompletions={[]} />
  }

  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const admin = createAdminClient()

  const { data: member } = await admin
    .from('members')
    .select('id, household_id')
    .eq('user_id', user.id)
    .limit(1)
    .single()

  if (!member) redirect('/household/create')

  const today = new Date().toISOString().slice(0, 10)
  const startOfDay = `${today}T00:00:00.000Z`
  const endOfDay = `${today}T23:59:59.999Z`

  // Members must be resolved before completions can be scoped to this
  // household. Tasks are independent, so it still costs only two round trips.
  const [{ data: tasks }, { data: members }] = await Promise.all([
    admin
      .from('tasks')
      .select('*')
      .eq('household_id', member.household_id)
      .order('category', { ascending: true })
      .order('title', { ascending: true }),
    admin
      .from('members')
      .select('id, name, color')
      .eq('household_id', member.household_id),
  ])

  const memberMap = new Map((members ?? []).map((m) => [m.id, m]))
  const enrichedTasks = (tasks ?? []).map((t) => ({
    ...t,
    assigned_member: t.assigned_member_id ? memberMap.get(t.assigned_member_id) ?? null : null,
  }))

  // This query previously had NO household filter and ran through the
  // service-role client, which bypasses RLS: it read every household's
  // completion rows on every page load and scaled with total app users.
  // The JS-side task_id filter that followed hid the over-fetch but did not
  // prevent it. Scope it in SQL instead.
  const memberIds = (members ?? []).map((m) => m.id)

  const { data: allCompletions } = memberIds.length
    ? await admin
        .from('task_completions')
        .select('*')
        .in('member_id', memberIds)
        .gte('completed_at', startOfDay)
        .lte('completed_at', endOfDay)
    : { data: [] }

  const taskIds = new Set((tasks ?? []).map((t) => t.id))
  const completions = (allCompletions ?? []).filter((c) => taskIds.has(c.task_id))

  return <TasksView initialTasks={enrichedTasks} initialCompletions={completions} />
}
